// UwbRoom, local USB / LAN reader. Windows .NET Framework 4.8, no NuGet dependencies.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Ports;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class TagDevice
{
    const string Child = @"USB\VID_303A&PID_1001&MI_00";
    const string ParentPrefix = @"USB\VID_303A&PID_1001\";

    internal static bool MatchesParent(string parent, string device)
    {
        return Pairing.ValidId(device) && parent != null &&
            parent.StartsWith(ParentPrefix, StringComparison.OrdinalIgnoreCase) &&
            parent.Substring(ParentPrefix.Length).Replace(":", "").Equals(device, StringComparison.OrdinalIgnoreCase);
    }

    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern uint CM_Locate_DevNodeW(out uint node, string id, uint flags);
    [DllImport("cfgmgr32.dll")]
    static extern uint CM_Get_Parent(out uint parent, uint node, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern uint CM_Get_Device_IDW(uint node, StringBuilder id, uint capacity, uint flags);

    // Enumerate the live CDC interface, not every serial port on the PC. A stale
    // PortName in the registry is insufficient: the parent must be present.
    public static string Find(string device)
    {
        using (var devices = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Enum\" + Child))
        {
            if (devices == null) return null;
            foreach (string instance in devices.GetSubKeyNames())
            {
                uint node, parent;
                var name = new StringBuilder(512);
                if (CM_Locate_DevNodeW(out node, Child + "\\" + instance, 0) != 0 ||
                    CM_Get_Parent(out parent, node, 0) != 0 ||
                    CM_Get_Device_IDW(parent, name, (uint)name.Capacity, 0) != 0 ||
                    !MatchesParent(name.ToString(), device)) continue;
                using (var p = devices.OpenSubKey(instance + @"\Device Parameters"))
                {
                    if (p == null) continue;
                    string port = p.GetValue("PortName") as string;
                    if (port != null && Regex.IsMatch(port, @"\ACOM[1-9][0-9]{0,3}\z")) return port;
                }
            }
        }
        return null;
    }
}

internal sealed class Feed
{
    readonly object gate = new object();
    readonly object control = new object();
    readonly ManualResetEvent idle = new ManualResetEvent(true);
    readonly AutoResetEvent changed = new AutoResetEvent(false);
    readonly AutoResetEvent radioChanged = new AutoResetEvent(false);
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly long epoch = (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000;
    readonly string run = Guid.NewGuid().ToString("N");
    readonly Queue<Reading> rows = new Queue<Reading>();
    long sequence;
    readonly string device;
    int? tag;
    string status = "missing", port = "";
    volatile bool paused, closing;
    Thread thread, radioThread;
    internal const int TimeoutMs = 1500;
    const int MaxSkewMs = 155; // Keep aligned with web/sweeps.mjs.
    internal volatile bool RadioEnabled;
    internal volatile string Hint;
    internal bool RadioOff { get { return closing; } }
    string wifiIp = "", portalSsid = "";
    long lastReply, wifiQueries, wifiBroadcasts, wifiReplies;
    long wifiTimeouts, wifiInvalid, wifiSocketErrors, wifiEmpty, wifiRepeated, wifiSkipped;
    long wifiPartialFresh, wifiFullFresh, wifiLastFullAt, wifiRttMs;
    int wifiFreshMask;
    uint lastBoot;
    bool preferWifi;
    readonly uint?[] radioSequence = new uint?[26];
    readonly long[] lastTime = new long[26];
    readonly bool[] viaUsb = new bool[26];

    struct Reading
    {
        public long seq, t;
        public string json;
    }

    public bool Paused { get { return paused; } }
    public long Now { get { return epoch + clock.ElapsedMilliseconds; } }

    internal Feed(string identity)
    {
        if (identity != null && !Pairing.ValidId(identity)) throw new ArgumentException("Invalid tag identity");
        device = identity;
    }

    internal string Transport = "off";
    public void Start(string transport = "both")
    {
        if (device == null) return; // Local demo only. Never open an arbitrary serial port.
        Transport = transport;
        if (transport == "usb" || transport == "both")
        {
            thread = new Thread(Listen) { IsBackground = true, Name = "Tag USB reader" };
            thread.Start();
        }
        if (transport == "wifi" || transport == "both")
        {
            if (transport == "wifi") Pause(true);
            radioThread = new Thread(ListenRadio) { IsBackground = true, Name = "Tag LAN reader" };
            radioThread.Start();
        }
    }

    public bool Pause(bool pause)
    {
        lock (control)
        {
            paused = pause;
            changed.Set();
            if (pause && !idle.WaitOne(1800)) return false;
            return true;
        }
    }

    public void Close()
    {
        closing = true;
        changed.Set();
        radioChanged.Set();
        if (thread != null) thread.Join(1800);
        if (radioThread != null) radioThread.Join(1800);
    }

    void ListenRadio()
    {
        var radio = new Radio(this, device);
        while (!closing)
        {
            int wait = 3000;
            try { wait = radio.Poll(); }
            catch (Exception) { radio.Forget(); } // adapter removed or settings temporarily inaccessible
            if (!closing) radioChanged.WaitOne(wait);
        }
        radio.Forget();
    }

    internal void ResetRadio()
    {
        lock (gate)
        {
            lastReply = wifiLastFullAt = 0;
            wifiFreshMask = 0;
            wifiIp = "";
            preferWifi = false;
        }
    }

    internal void QueryTimedOut() { lock (gate) ++wifiTimeouts; }
    internal void InvalidReply() { lock (gate) ++wifiInvalid; }
    internal void SocketError() { lock (gate) ++wifiSocketErrors; }

    internal void QuerySent(bool broadcast)
    {
        lock (gate)
        {
            ++wifiQueries;
            if (broadcast) ++wifiBroadcasts;
        }
    }

    internal void State(string value, string found = null)
    {
        lock (gate)
        {
            status = value;
            if (status != "connected") portalSsid = "";
            if (found != null) port = found;
        }
    }

    void Listen()
    {
        while (!closing)
        {
            if (paused) { changed.WaitOne(500); continue; }
            idle.Reset();
            string next = "missing";
            try
            {
                string found = TagDevice.Find(device);
                if (!paused && !closing && found != null)
                {
                    State("missing", found);
                    using (var serial = new SerialPort(found, 115200, Parity.None, 8, StopBits.One))
                    {
                        serial.DtrEnable = true;
                        serial.RtsEnable = false;
                        serial.Handshake = Handshake.None;
                        serial.ReadTimeout = 200;
                        serial.Encoding = Encoding.ASCII;
                        serial.Open();
                        // The C3 may have queued a few old USB lines while the
                        // port was closed. Do not time-stamp those as new ranges.
                        Thread.Sleep(100);
                        serial.DiscardInBuffer();
                        // Never send commands or change the device configuration.
                        State("connected", found);
                        long probeAt = Now + 1500;
                        var line = new StringBuilder(200);
                        var buffer = new byte[4096];
                        while (!paused && !closing)
                        {
                            if (Now >= probeAt)
                            {
                                if (TagDevice.Find(device) != found) break;
                                probeAt = Now + 1500;
                            }
                            int count;
                            try { count = serial.Read(buffer, 0, buffer.Length); }
                            catch (TimeoutException) { continue; }
                            if (count < 1) break;
                            for (int i = 0; i < count; ++i)
                            {
                                byte b = buffer[i];
                                if (b == 10)
                                {
                                    if (line.Length > 0 && line.Length < 512) Parse(line.ToString());
                                    line.Clear();
                                }
                                else if (b != 13 && line.Length < 512) line.Append((char)b);
                            }
                        }
                    }
                }
            }
            catch (UnauthorizedAccessException) { next = "busy"; }
            catch (IOException) { next = "error"; }
            catch (Exception) { next = "error"; }
            finally { State(next); idle.Set(); }
            if (!closing) changed.WaitOne(900);
        }
    }

    static readonly Regex Distance = new Regex(
        @"^BU01_DISTANCE anchor=(\d+) distance=(\S+) m raw=(\S+) m rx=(\S+) dBm fp=(\S+) dBm quality=(\S+)(?: sweep=([0-9]{1,10}))?$",
        RegexOptions.CultureInvariant | RegexOptions.Compiled);
    static readonly Regex Tag = new Regex(@"^tag ID=0x([0-9A-Fa-f]{1,2})$");
    static readonly Regex Connected = new Regex(@"^TRACKING_WIFI connected ip=([0-9.]{7,15})(?: |$)");
    static readonly Regex Setup = new Regex(@"^TRACKING_SETUP ssid=([A-Za-z0-9_-]{1,32})(?: |$)");
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    static string Number(string field, bool range)
    {
        double n;
        if (!Double.TryParse(field, NumberStyles.Float, Inv, out n) || Double.IsNaN(n) ||
            Double.IsInfinity(n) || (range && (n < 0.05 || n > 100))) return "null";
        return n.ToString("R", Inv);
    }

    internal void Parse(string line)
    {
        var m = Distance.Match(line);
        if (!m.Success)
        {
            var id = Tag.Match(line);
            if (id.Success) lock (gate) tag = Int32.Parse(id.Groups[1].Value, NumberStyles.HexNumber, Inv);
            var ip = Connected.Match(line);
            if (ip.Success) Hint = ip.Groups[1].Value;
            var setup = Setup.Match(line);
            if (setup.Success) lock (gate) portalSsid = setup.Groups[1].Value;
            if (line == "TRACKING_SETUP stopped") lock (gate) portalSsid = "";
            return;
        }
        int anchor;
        if (!Int32.TryParse(m.Groups[1].Value, out anchor) || anchor < 1 || anchor > 25) return;
        long? sweepId = null;
        if (m.Groups[7].Success)
        {
            uint value;
            if (!UInt32.TryParse(m.Groups[7].Value, NumberStyles.None, Inv, out value)) return;
            sweepId = value;
        }
        string d = Number(m.Groups[2].Value, true), raw = Number(m.Groups[3].Value, true);
        if (raw == "null" || d == "null") return;
        lock (gate)
        {
            long now = Now;
            if (paused || closing || WifiActive(now)) return;
            Append(anchor, now, true, raw, d, Number(m.Groups[4].Value, false),
                Number(m.Groups[5].Value, false), Number(m.Groups[6].Value, false), null, sweepId);
        }
    }

    bool WifiSeen(long now) { return !RadioOff && lastReply != 0 && now - lastReply < TimeoutMs; }
    bool WifiActive(long now) { return WifiSeen(now) && (preferWifi || paused || status != "connected"); }

    internal void Receive(RadioPacket packet, IPAddress source, long at, long rttMs = 0)
    {
        lock (gate)
        {
            if (RadioOff) return;
            long now = Now;
            string ip = source.ToString();
            // With a functioning USB feed, require a second timely reply before
            // switching. Never mix both transports into a single live stream.
            preferWifi = paused || status != "connected" || (WifiSeen(now) && wifiIp == ip && lastBoot == packet.Boot);
            if (lastBoot != packet.Boot)
            {
                Array.Clear(radioSequence, 0, radioSequence.Length);
                wifiLastFullAt = 0;
            }
            lastBoot = packet.Boot;
            lastReply = now;
            // Count authenticated traffic even when the tag's cache is empty,
            // all entries are repeats, or USB is still the preferred source.
            ++wifiReplies;
            wifiRttMs = rttMs;
            wifiFreshMask = 0;
            wifiIp = ip;
            if (packet.Samples.Count == 0) ++wifiEmpty;
            if (!preferWifi)
            {
                if (packet.Samples.Count != 0) ++wifiSkipped;
                return;
            }
            tag = packet.Tag;
            if (packet.Samples.Count == 0) return;
            bool newSequence = false;
            long oldest = 0, newest = 0;
            // Verify sorts by descending age. A successful retry can put any
            // anchor last. UWR1 has no sweep counter, so group by signed reply.
            foreach (var sample in packet.Samples)
            {
                int id = sample.Id;
                var previous = radioSequence[id];
                if (previous.HasValue && unchecked((int)(sample.Seq - previous.Value)) <= 0) continue;
                radioSequence[id] = sample.Seq;
                newSequence = true;
                long t = at - sample.Age;
                // USB has no packet sequence. Drop overlapping cached ranges on
                // takeover, allowing for the serial buffer and network latency.
                if (now - t >= TimeoutMs || t <= lastTime[id] + (viaUsb[id] ? 100 : 0)) continue;
                if (wifiFreshMask == 0) oldest = t;
                newest = t;
                wifiFreshMask |= 1 << (id - 21);
                Append(id, t, false, (sample.Raw / 100m).ToString(Inv), (sample.Distance / 100m).ToString(Inv),
                    (sample.Rx / 10m).ToString(Inv), (sample.Fp / 10m).ToString(Inv), (sample.Quality / 10m).ToString(Inv),
                    sample.Seq, wifiReplies);
            }
            if (!newSequence) ++wifiRepeated;
            else if (wifiFreshMask == 0) ++wifiSkipped;
            else if (wifiFreshMask == 15 && newest - oldest <= MaxSkewMs)
            {
                ++wifiFullFresh;
                wifiLastFullAt = oldest;
            }
            else ++wifiPartialFresh;
        }
    }

    void Append(int anchor, long at, bool usb, string raw, string d, string rx, string fp, string q,
        uint? tagSeq = null, long? sweepId = null)
    {
        lastTime[anchor] = at;
        viaUsb[anchor] = usb;
        var row = new Reading { seq = ++sequence, t = at };
        row.json = String.Format(Inv,
            "{{\"seq\":{0},\"t\":{1},\"id\":{2},\"raw\":{3},\"d\":{4},\"rx\":{5},\"fp\":{6},\"q\":{7}{8},\"link\":\"{9}\"{10}}}",
            row.seq, row.t, anchor, raw, d, rx, fp, q,
            sweepId.HasValue ? ",\"sweepId\":" + sweepId.Value.ToString(Inv) : "", usb ? "usb" : "wifi",
            (tag.HasValue ? ",\"tag\":" + tag.Value.ToString(Inv) : "") +
            (tagSeq.HasValue ? String.Format(Inv, ",\"boot\":\"{0:x8}\",\"tagSeq\":{1}", lastBoot, tagSeq.Value) : ""));
        rows.Enqueue(row);
        Trim(Now);
    }

    void Trim(long now)
    {
        while (rows.Count > 0 && (rows.Peek().t < now - 120000 || rows.Count > 12000)) rows.Dequeue();
    }

    public string Snapshot(long after)
    {
        lock (gate)
        {
            long now = Now;
            Trim(now);
            if (after > sequence) after = 0;
            var data = new StringBuilder(256);
            bool usb = !paused && !closing && status == "connected";
            bool wifi = WifiActive(now), seen = WifiSeen(now);
            string state = device == null ? "unpaired" : wifi ? "connected" : paused ? "paused" : status;
            data.AppendFormat(Inv,
                "{{\"run\":\"{0}\",\"connected\":{1},\"status\":\"{2}\",\"port\":\"{3}\",\"tag\":{4},\"seq\":{5},\"now\":{6}," +
                "\"link\":\"{7}\",\"wifiIp\":\"{8}\",\"wifiSeen\":{9},\"usbConnected\":{10},\"wifiEnabled\":{11},\"portalSsid\":\"{12}\",\"usbPaused\":{13},",
                run, (wifi || usb) ? "true" : "false", state, port, tag.HasValue ? tag.Value.ToString(Inv) : "null", sequence, now,
                wifi ? "wifi" : usb ? "usb" : "none", seen ? wifiIp : "", seen ? "true" : "false",
                usb ? "true" : "false", RadioEnabled ? "true" : "false", usb ? portalSsid : "", paused ? "true" : "false");
            data.AppendFormat(Inv,
                "\"wifiTimeouts\":{0},\"wifiInvalid\":{1},\"wifiSocketErrors\":{2},\"wifiEmpty\":{3},\"wifiRepeated\":{4}," +
                "\"wifiSkipped\":{5},\"wifiPartialFresh\":{6},\"wifiFullFresh\":{7},\"wifiFreshMask\":{8},\"wifiLastFullAt\":{9},\"wifiRttMs\":{10},",
                wifiTimeouts, wifiInvalid, wifiSocketErrors, wifiEmpty, wifiRepeated, wifiSkipped, wifiPartialFresh,
                wifiFullFresh, wifiFreshMask, wifiLastFullAt == 0 ? "null" : wifiLastFullAt.ToString(Inv),
                lastReply == 0 ? "null" : wifiRttMs.ToString(Inv));
            data.AppendFormat(Inv,
                "\"wifiBoot\":{0},\"wifiLastReply\":{1},\"wifiQueries\":{2},\"wifiBroadcasts\":{3},\"wifiReplies\":{4},\"samples\":[",
                lastReply == 0 ? "null" : "\"" + lastBoot.ToString("x8", Inv) + "\"",
                lastReply == 0 ? "null" : lastReply.ToString(Inv), wifiQueries, wifiBroadcasts, wifiReplies);
            bool first = true;
            foreach (var row in rows)
            {
                if (row.seq <= after) continue;
                if (!first) data.Append(',');
                data.Append(row.json);
                first = false;
            }
#if SPATIAL
            return data.Append("],\"transport\":\"").Append(Transport).Append("\"}").ToString();
#else
            return data.Append("]}").ToString();
#endif
        }
    }
}

internal static class Host
{
#if SPATIAL
    const int Port = 8766;
    const string Authority = "127.0.0.1:8766";
    static readonly object SourceLock = new object();
    static void SetSource(string transport)
    {
        lock (SourceLock)
        {
            if (stopping || feed.Transport == transport) return;
            feed.Close();
            var next = new Feed(Pairing.Resolve(Pairing.Folder));
            if (transport != "off") next.Start(transport);
            feed = next;
        }
    }
#else
    const int Port = 8765;
    const string Authority = "127.0.0.1:8765";
#endif
    const string Origin = "http://" + Authority;
    static readonly string Root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web");
    static volatile Feed feed;
    static volatile bool stopping;
    static int openClients;

    static void OpenPage()
    {
        Process.Start(new ProcessStartInfo(Origin + "/") { UseShellExecute = true });
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool browser = Array.IndexOf(args, "--no-browser") < 0;
        bool first;
        using (var mutex = new Mutex(true, @"Local\UwbRoom_" + Port, out first))
        {
            if (!first)
            {
                if (browser) OpenPage();
                return 0;
            }
            feed = new Feed(Pairing.Resolve(Pairing.Folder));
            var listener = new TcpListener(IPAddress.Loopback, Port);
            listener.ExclusiveAddressUse = true;
            try { listener.Start(24); }
            catch (SocketException)
            {
                if (browser) MessageBox.Show("Локальный порт " + Port + " занят. Закройте другое приложение на этом порту.", "UWB Room");
                return 1;
            }
            try
            {
#if !SPATIAL
                if (Array.IndexOf(args, "--wifi-only") >= 0) feed.Pause(true);
                feed.Start();
#endif
                var worker = new Thread(delegate() { Accept(listener); }) { IsBackground = true };
                worker.Start();
                Application.EnableVisualStyles();
                using (var tray = new NotifyIcon())
                using (var menu = new ContextMenuStrip())
                using (var timer = new System.Windows.Forms.Timer())
                {
                    tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;
                    tray.Text = "UWB Room · ESP32-C3";
                    tray.DoubleClick += delegate { OpenPage(); };
                    menu.Items.Add("Открыть карту", null, delegate { OpenPage(); });
#if SPATIAL
                    tray.Text = "Контур XYZ · ESP32-C3";
                    menu.Items.Add("Отключить источник", null, delegate { SetSource("off"); });
#else
                    var toggle = menu.Items.Add("Освободить COM", null, delegate { feed.Pause(!feed.Paused); });
                    menu.Opening += delegate { toggle.Text = feed.Paused ? "Подключить USB" : "Освободить COM"; };
#endif
                    menu.Items.Add("Завершить работу", null, delegate { stopping = true; });
                    tray.ContextMenuStrip = menu;
                    tray.Visible = true;
                    timer.Interval = 200;
                    timer.Tick += delegate { if (stopping) Application.ExitThread(); };
                    timer.Start();
                    if (browser) OpenPage();
                    Application.Run();
                    tray.Visible = false;
                }
            }
            finally { stopping = true; listener.Stop(); feed.Close(); }
            return 0;
        }
    }

    static void Accept(TcpListener listener)
    {
        while (!stopping)
        {
            TcpClient socket;
            try { socket = listener.AcceptTcpClient(); }
            catch (SocketException) { if (stopping) return; continue; }
            catch (ObjectDisposedException) { return; }
            if (Interlocked.Increment(ref openClients) > 24)
            {
                Interlocked.Decrement(ref openClients);
                socket.Close();
                continue;
            }
            ThreadPool.QueueUserWorkItem(Serve, socket);
        }
    }

    static void Serve(object item)
    {
        try
        {
            using (var client = (TcpClient)item)
            {
                client.ReceiveTimeout = 2500;
                client.SendTimeout = 3000;
                client.NoDelay = true;
                using (var stream = client.GetStream())
                {
                    byte[] bytes = new byte[12288];
                    int count = 0;
                    long until = feed.Now + 3000;
                    while (count < bytes.Length && feed.Now < until)
                    {
                        int n = stream.Read(bytes, count, bytes.Length - count);
                        if (n <= 0) return;
                        count += n;
                        string request = Encoding.ASCII.GetString(bytes, 0, count);
                        int end = request.IndexOf("\r\n\r\n", StringComparison.Ordinal);
                        if (end < 0) continue;
                        Respond(stream, request.Substring(0, end).Split(new[] {"\r\n"}, StringSplitOptions.None));
                        return;
                    }
                }
            }
        }
        catch (IOException) { }
        catch (SocketException) { }
        catch (Exception) { }
        finally { Interlocked.Decrement(ref openClients); }
    }

    static void Respond(NetworkStream stream, string[] lines)
    {
        string[] start = lines[0].Split(' ');
        if (start.Length != 3 || (start[0] != "GET" && start[0] != "POST"))
        { Error(stream, "400 Bad Request"); return; }
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 1; i < lines.Length; ++i)
        {
            int colon = lines[i].IndexOf(':');
            if (colon < 1) { Error(stream, "400 Bad Request"); return; }
            string key = lines[i].Substring(0, colon).Trim();
            if (headers.ContainsKey(key)) { Error(stream, "400 Bad Request"); return; }
            headers.Add(key, lines[i].Substring(colon + 1).Trim());
        }
        string host, origin, site;
        headers.TryGetValue("Host", out host);
        headers.TryGetValue("Origin", out origin);
        headers.TryGetValue("Sec-Fetch-Site", out site);
        if (host != Authority || (origin != null && origin != Origin) ||
            (start[0] == "POST" && origin != Origin) ||
            (site != null && site != "same-origin" && site != "none" && start[1] != "/"))
        { Error(stream, "403 Forbidden"); return; }
        string[] url = start[1].Split(new[] {'?'}, 2);
        string path = url[0];
        if (start[0] == "POST")
        {
            if (path == "/stop")
            {
                Json(stream, "{\"ok\":true}");
                stopping = true;
                return;
            }
#if SPATIAL
            if (path == "/usb" || path == "/wifi" || path == "/off")
            {
                SetSource(path.Substring(1));
                Json(stream, "{\"ok\":true}");
                return;
            }
#else
            if (path == "/pause" || path == "/resume")
            {
                if (!feed.Pause(path == "/pause")) { Error(stream, "503 Service Unavailable"); return; }
                Json(stream, "{\"ok\":true}");
                return;
            }
#endif
            Error(stream, "404 Not Found");
            return;
        }
        if (path == "/data")
        {
            long after = 0;
            if (url.Length > 1)
            {
                foreach (string pair in url[1].Split('&'))
                    if (pair.StartsWith("after=", StringComparison.Ordinal))
                        Int64.TryParse(pair.Substring(6), NumberStyles.None, CultureInfo.InvariantCulture, out after);
            }
            Json(stream, feed.Snapshot(after));
            return;
        }
        if (path == "/") path = "/index.html";
        string mime;
        switch (path)
        {
            case "/index.html": mime = "text/html; charset=utf-8"; break;
            case "/app.js": case "/geometry.js": case "/motion.mjs": case "/sweeps.mjs":
                mime = "text/javascript; charset=utf-8"; break;
            case "/app.css": mime = "text/css; charset=utf-8"; break;
            case "/sample.json": mime = "application/json; charset=utf-8"; break;
            default:
                if (!Regex.IsMatch(path, @"\A/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(svg|woff2)\z"))
                { Error(stream, "404 Not Found"); return; }
                mime = path.EndsWith(".svg", StringComparison.Ordinal) ? "image/svg+xml" : "font/woff2";
                break;
        }
        string file = Path.Combine(Root, path.Substring(1));
        if (!File.Exists(file) || (File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0)
        { Error(stream, "404 Not Found"); return; }
        Reply(stream, "200 OK", mime, File.ReadAllBytes(file));
    }

    static void Error(NetworkStream stream, string status)
    {
        Reply(stream, status, "text/plain", Encoding.ASCII.GetBytes(status));
    }

    static void Json(NetworkStream stream, string value)
    {
        Reply(stream, "200 OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(value));
    }

    static void Reply(NetworkStream stream, string status, string type, byte[] body)
    {
        byte[] head = Encoding.ASCII.GetBytes(
            "HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.Length +
            "\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
            "Referrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n" +
            "Content-Security-Policy: default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; " +
            "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; object-src 'none'; " +
            "frame-ancestors 'none'; form-action 'none'; base-uri 'none'\r\n\r\n");
        stream.Write(head, 0, head.Length);
        stream.Write(body, 0, body.Length);
    }
}
