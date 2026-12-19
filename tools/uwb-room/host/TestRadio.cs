// Offline tests. The host, network workers and serial port are never started.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Security.Cryptography;
using System.Threading;

internal static class TestRadio
{
    const string Device = "020000000001";
    const string Nonce = "deadbeefdeadbeef";
    const string Header = "UWR1|020000000001|deadbeefdeadbeef|15|d00f1234|";
    const string First = "4294967295,21,334,335,-717,-730,98,40";
    const string Rows = First + ";2,22,182,183,-722,-740,30,560;3,23,135,135,-815,-829,10,0;4,24,349,349,-833,-834,16,10";
    const string Fixture = Header + Rows + "|c9f8a2f227bc9ec33bda9cb9ee2b3e0221e0b5936b80402d16eedd8a89bb4e07";
    const string Usb = "BU01_DISTANCE anchor=21 distance=3.34 m raw=3.35 m rx=-71.7 dBm fp=-73.0 dBm quality=9.8";
    static readonly byte[] Key = TestKey();
    static byte[] TestKey()
    {
        var key = new byte[32];
        for (byte i = 0; i < key.Length; ++i) key[i] = i;
        return key;
    }
    static int checks;

    static void Check(bool success, string name)
    {
        if (!success) throw new Exception(name);
        ++checks;
    }

    static RadioPacket Read(string text, string nonce = Nonce)
    {
        byte[] bytes = Encoding.ASCII.GetBytes(text);
        return RadioPacket.Verify(Key, Device, nonce, bytes, bytes.Length);
    }

    static RadioPacket Signed(string rows, string header = Header)
    {
        string text = header + rows;
        using (var hmac = new HMACSHA256(Key))
        {
            string signature = BitConverter.ToString(hmac.ComputeHash(Encoding.ASCII.GetBytes(text))).Replace("-", "");
            return Read(text + "|" + signature.ToLowerInvariant());
        }
    }

    static LocalLan Lan(string ip, string mask = "255.255.255.0")
    {
        return LocalLan.Create(IPAddress.Parse(ip), IPAddress.Parse(mask), 1);
    }

    static void CheckPairing()
    {
        var folder = Path.Combine(Path.GetTempPath(), "room-test-" + Guid.NewGuid().ToString("N"));
        string identity = Path.Combine(folder, "device.id");
        string first = Path.Combine(folder, Device + ".key");
        string other = Path.Combine(folder, "020000000002.key");
        Directory.CreateDirectory(folder);
        try
        {
            Check(Pairing.Resolve(folder) == null, "unpaired");
            Check(new Feed(null).Snapshot(0).Contains("\"status\":\"unpaired\""), "demo available without pairing");
#if SPATIAL
            var spatial = new Feed(Device);
            Check(spatial.Snapshot(0).Contains("\"transport\":\"off\""), "no automatic reader on XYZ launch");
            Check(spatial.Snapshot(0).Contains("\"wifiQueries\":0"), "no XYZ datagrams at startup");
            Check(spatial.Snapshot(0).Contains("\"usbConnected\":false"), "no XYZ serial port at startup");
            spatial.Close();
#endif
            File.WriteAllText(first, new string('a', 64));
            Check(Pairing.Resolve(folder) == Device, "legacy file");
            File.WriteAllText(identity, @"..\secret");
            Check(Pairing.Resolve(folder) == null, "invalid explicit selection cannot trigger fallback");
            File.Delete(identity);
            File.WriteAllText(other, new string('b', 64));
            Check(Pairing.Resolve(folder) == null, "ambiguous pairing");
            File.WriteAllText(identity, "02aabbccddee\r\n");
            Check(Pairing.Resolve(folder) == "02AABBCCDDEE", "explicit USB-only selection");
            File.WriteAllText(identity, Device);
            Check(Pairing.Resolve(folder) == Device, "explicit selection wins");
            Check(TagDevice.MatchesParent(@"USB\VID_303A&PID_1001\02:00:00:00:00:01", Device) &&
                !TagDevice.MatchesParent(@"USB\VID_303A&PID_1001\02:00:00:00:00:02", Device) &&
                !TagDevice.MatchesParent(@"USB\VID_1234&PID_1001\02:00:00:00:00:01", Device), "only paired USB identity");
        }
        finally
        {
            File.Delete(first);
            File.Delete(other);
            File.Delete(identity);
            Directory.Delete(folder);
        }
    }

    static void CheckSchedule(LocalLan lan, IPAddress source)
    {
        var networks = new List<LocalLan> { lan };
        var plan = new RadioSchedule();
        Check(plan.Interval(0, source) == 300 && plan.ReplyTimeout(0, source) == 240, "no accelerated discovery");
        Check(plan.Next(0, networks, "localhost", source.ToString()).Equals(source), "initial manual IP");
        Check(plan.Next(300, networks, source.ToString(), null).Equals(source), "new USB hint");
        Check(plan.Next(600, networks, source.ToString(), source.ToString()).Equals(lan.Broadcast), "single broadcast");
        Check(plan.Next(900, networks, null, source.ToString()) == null, "hints alone are not verified");
        plan = new RadioSchedule();
        plan.Verified(source, 0);
        Check(plan.Interval(0, lan.Broadcast) == 100 && plan.Interval(0, source) == 100 && plan.Interval(100, source) == 100 &&
            plan.ReplyTimeout(100, source) == 100, "keep active cadence through an isolated loss");
        Check(plan.Interval(100, lan.Broadcast) == 300 && plan.ReplyTimeout(100, lan.Broadcast) == 240 &&
            plan.Interval(Feed.TimeoutMs, source) == 300, "no accelerated discovery or stale IP");
        int direct = 0, lastBroadcast = -3000;
        for (int t = RadioSchedule.PollMs; t <= 15900; t += RadioSchedule.PollMs)
        {
            var destination = plan.Next(t, networks, null, source.ToString());
            Check(destination != null, "temporary loss leaves no idle polling slots");
            if (destination.Equals(source)) { ++direct; continue; }
            Check(t > Feed.TimeoutMs && destination.Equals(lan.Broadcast) &&
                t - lastBroadcast >= RadioSchedule.DiscoveryMs, "bounded recovery discovery");
            lastBroadcast = t;
        }
        Check(direct >= 48 && lastBroadcast > 10000, "retain verified peer during 15.7 s gap");
        var moved = IPAddress.Parse("192.168.10.81");
        Check(plan.Next(16200, networks, null, moved.ToString()).Equals(moved), "honor changed manual IP");
        Check(plan.Next(16500, networks, null, moved.ToString()).Equals(source), "preserve authenticated route");
        plan.Verified(moved, 16500);
        Check(plan.Next(16800, networks, null, source.ToString()).Equals(moved), "new signed peer wins");
        var other = Lan("192.168.20.5");
        networks[0] = other;
        var fallback = plan.Next(18600, networks, source.ToString(), moved.ToString());
        Check(fallback == null || fallback.Equals(other.Broadcast), "old network is no longer eligible");
        networks[0] = lan;
        int sent = 0;
        for (int t = 48000; t < 51000; t += RadioSchedule.PollMs)
            if (plan.Next(t, networks, null, moved.ToString()) != null) ++sent;
        Check(sent == 2, "long outage backs off to one directed probe and one discovery per 3 s");
    }

    static void CheckCadence(IPAddress source)
    {
        var feed = new Feed(Device);
        var plan = new RadioSchedule();
        long start = feed.Now;
        // 10 ideal 180 ms cycles, stored as the latest complete snapshot.
        // A 100 ms reader sees repeats but must never emit a second point.
        for (int tick = 0; tick < 1800; tick += plan.Interval(tick, source))
        {
            int cycle = tick / 180, age = tick % 180;
            var rows = new string[4];
            for (int i = 0; i < 4; ++i)
                rows[i] = (4 * cycle + i + 1) + "," + (21 + i) + ",180,181,-780,-820,20," + (age + 30 * (3 - i));
            plan.Verified(source, tick);
            feed.QuerySent(false);
            feed.Receive(Signed(String.Join(";", rows)), source, start + tick);
        }
        string json = feed.Snapshot(36);
        Check(json.Contains("\"wifiReplies\":18,") && json.Contains("\"wifiRepeated\":8,") &&
            json.Contains("\"wifiFullFresh\":10,") && json.Contains("\"seq\":40,\"now\"") &&
            json.Split(new[] { "\"sweepId\":18," }, StringSplitOptions.None).Length == 5,
            "100 ms polling consumes exactly 10 ideal cycles in 1.8 s");
    }

    static void CheckSweeps(IPAddress source)
    {
        var usb = new Feed(Device);
        usb.State("connected", "COM7");
        usb.Parse(Usb);
        Check(!usb.Snapshot(0).Contains("\"sweepId\""), "legacy USB remains unnumbered");
        usb.Parse(Usb + " sweep=4294967295");
        usb.Parse(Usb + " sweep=0");
        usb.Parse(Usb + " sweep=4294967296");
        usb.Parse(Usb + " sweep=-1");
        string json = usb.Snapshot(1);
        Check(json.Contains("\"sweepId\":4294967295,") && json.Contains("\"sweepId\":0,") &&
            usb.Snapshot(3).Contains("\"samples\":[]"), "USB accepts uint32 sweep IDs including zero only");

        var feed = new Feed(Device);
        const string retry = "4,21,334,335,-717,-730,98,1;1,22,182,183,-722,-740,30,156;" +
            "2,23,135,135,-815,-829,10,75;3,24,349,349,-833,-834,16,30";
        long start = feed.Now - 700;
        var packet = Signed(retry);
        feed.Receive(packet, source, start, 24);
        json = feed.Snapshot(0);
        Check(json.Contains("\"wifiFullFresh\":1,\"wifiFreshMask\":15,\"wifiLastFullAt\":" + (start - 156)) &&
            json.Contains("\"wifiRttMs\":24") &&
            json.Split(new[] { "\"sweepId\":1," }, StringSplitOptions.None).Length == 5 &&
            json.IndexOf("\"id\":22") < json.IndexOf("\"id\":21"), "one complete signed reply in age order, retry of 21 last");
        feed.Receive(packet, source, start + 100);
        feed.Receive(Signed(""), source, start + 200);
        Check(feed.Snapshot(4).Contains("\"samples\":[]") &&
            feed.Snapshot(4).Contains("\"wifiEmpty\":1,\"wifiRepeated\":1"), "empty and repeated replies are distinct");
        feed.Receive(Signed(retry.Replace("2,23,", "5,23,")), source, start + 300);
        json = feed.Snapshot(4);
        Check(json.Contains("\"wifiPartialFresh\":1,\"wifiFullFresh\":1,\"wifiFreshMask\":4") &&
            json.Contains("\"id\":23") && json.Contains("\"sweepId\":4,") &&
            feed.Snapshot(5).Contains("\"samples\":[]"), "only new anchor in a mixed reply");
        feed.Receive(Signed(retry.Replace(",156;", ",157;"), Header.Replace("d00f", "beef")), source, start + 600);
        json = feed.Snapshot(5);
        Check(json.Contains("\"wifiPartialFresh\":2,\"wifiFullFresh\":1,\"wifiFreshMask\":15,\"wifiLastFullAt\":null"),
            "156 ms skew cannot count as full, reboot clears old timestamp");
        feed.Receive(Signed("8,21,110,110,0,0,7,1500", Header.Replace("d00f", "beef")), source, feed.Now);
        feed.QueryTimedOut();
        feed.InvalidReply();
        feed.SocketError();
        json = feed.Snapshot(9);
        Check(json.Contains("\"wifiSkipped\":1") && json.Contains("\"samples\":[]") &&
            json.Contains("\"wifiTimeouts\":1,\"wifiInvalid\":1,\"wifiSocketErrors\":1"), "expired sample and transport counters");
    }

    static void Main(string[] args)
    {
        CheckPairing();
        Check(RadioPacket.Key(null) == null && RadioPacket.Key("xyz") == null &&
              RadioPacket.Key(new string('f', 65)) == null && RadioPacket.Key(new string('g', 64)) == null, "key syntax");
        Check(Encoding.ASCII.GetString(RadioPacket.Query(Key, Device, Nonce)) ==
            "UWQ1|020000000001|deadbeefdeadbeef|ad6256e141136cde70a4427fd07e62726a401111e7bad6689379e4bec9627872", "query fixture");
        Check(RadioPacket.Nonce().Length == 16 && RadioPacket.Nonce() != RadioPacket.Nonce(), "fresh random nonce");
        Check(Read(Header + "|d564335b164d69245047ed34f0d05c779c809f14b5bacc239d9650cebd48926a").Samples.Count == 0, "empty reply");
        var packet = Read(Fixture);
        Check(packet != null && packet.Tag == 15 && packet.Samples.Count == 4 && packet.Boot == 0xd00f1234, "four-anchor fixture");
        Check(packet.Samples[0].Id == 22 && packet.Samples[3].Age == 0, "oldest first");
        Check(Read(Fixture.Replace("334", "333")) == null && Read(Fixture + "\n") == null &&
              Read(Fixture.Substring(0, Fixture.Length - 1) + "0") == null, "tamper");
        Check(Read(Fixture, "aaaaaaaaaaaaaaaa") == null, "nonce replay");
        Check(Signed(Rows, Header.Replace(Device, "020000000002")) == null, "wrong target");
        Check(Signed(Rows, Header.Replace("1234", "123")) == null, "boot width");
        Check(Signed(First + ";" + First) == null && Signed(First.Replace(",21,", ",20,")) == null, "anchor validation");
        Check(Signed("4294967296,21,100,100,0,0,0,0") == null && Signed("1,2") == null, "overflow and bad row");
        Check(Signed("1,21,100,100,0,0,0,3001;2,22,0,0,0,0,0,10").Samples.Count == 0, "stale and impossible rows");

        var lan = Lan("192.168.10.5", "255.255.255.128");
        Check(lan.Broadcast.ToString() == "192.168.10.127" && lan.Hint("192.168.10.126") != null, "CIDR broadcast");
        foreach (var ip in new[] { null, "bogus", "8.8.8.8", "192.168.10.0", "192.168.10.5", "192.168.10.127",
                                  "192.168.10.128", "10.0.0.1", "192.168.10.010", "localhost", "::1", "127.0.0.1" })
            Check(lan.Hint(ip) == null, "blocked destination " + ip);
        Check(Lan("172.16.0.1", "255.240.0.0") != null && Lan("10.0.0.1", "255.0.0.0") != null, "private prefixes");
        Check(Lan("172.32.0.1") == null && Lan("192.168.1.1", "255.0.0.0") == null && Lan("10.0.0.2", "255.0.255.0") == null &&
              Lan("10.0.0.2", "255.255.255.254") == null && Lan("8.8.8.8") == null, "unsafe subnet");

        var source = IPAddress.Parse("192.168.10.80");
        CheckSchedule(lan, source);
        CheckCadence(source);
        CheckSweeps(source);
        var feed = new Feed(Device);
        Check(feed.Snapshot(0).Contains("\"link\":\"none\"") && feed.Snapshot(0).Contains("\"wifiEnabled\":false"), "offline");
        Check(feed.Snapshot(0).Contains("\"wifiBoot\":null,\"wifiLastReply\":null"), "no radio replies yet");
        feed.RadioEnabled = true;
        feed.State("connected", "COM7");
        feed.Parse("TRACKING_WIFI connected ip=192.168.10.80");
        feed.Parse("TRACKING_SETUP ssid=UWB-Tag-15-0001 ip=192.168.4.1");
        feed.Parse("raw log must_never_show_up");
        string json = feed.Snapshot(0);
        Check(feed.Hint == source.ToString() && json.Contains("\"portalSsid\":\"UWB-Tag-15-0001\"") &&
              !json.Contains("must_never_show_up"), "USB hint and portal only");
        feed.Parse("TRACKING_SETUP stopped");
        feed.Parse(Usb);
        Check(!feed.Snapshot(0).Contains("\"tagSeq\""), "no invented sequence on USB");
        feed.QuerySent(true);
        feed.Receive(packet, source, feed.Now);
        json = feed.Snapshot(0);
        Check(json.Contains("\"portalSsid\":\"\"") && json.Contains("\"link\":\"usb\"") && json.Contains("\"wifiSeen\":true"), "first probe");
        feed.QuerySent(false);
        feed.Receive(packet, source, feed.Now);
        feed.QuerySent(false);
        feed.Receive(packet, source, feed.Now);
        feed.Parse(Usb);
        json = feed.Snapshot(0);
        Check(json.Contains("\"link\":\"wifi\"") && json.Contains("\"wifiIp\":\"192.168.10.80\"") &&
              json.Contains("\"usbConnected\":true") && json.Contains("\"seq\":4,\"now\""), "takeover without duplicates");
        Check(json.Contains("\"id\":22,\"raw\":1.83,\"d\":1.82,\"rx\":-72.2,\"fp\":-74,\"q\":3") &&
              feed.Snapshot(4).Contains("\"samples\":[]"), "units and cursor");
        Check(json.Contains("\"link\":\"wifi\",\"tag\":15,\"boot\":\"d00f1234\",\"tagSeq\":2}") &&
            json.Contains("\"wifiQueries\":3,\"wifiBroadcasts\":1,\"wifiReplies\":3"), "tag identities and packet counters");
        feed.QuerySent(false);
        feed.Receive(Signed(""), source, feed.Now);
        json = feed.Snapshot(4);
        Check(json.Contains("\"wifiReplies\":4,\"samples\":[]") && json.Contains("\"wifiBoot\":\"d00f1234\"") &&
            !json.Contains("\"wifiLastReply\":null"), "signed empty reply updates only radio activity");
        Check(feed.Pause(true), "pause USB");
        feed.Receive(Signed("0,21,100,100,-790,-800,6,0"), source, feed.Now + 120);
        json = feed.Snapshot(4);
        Check(json.Contains("\"usbPaused\":true") && json.Contains("\"usbConnected\":false") && json.Contains("\"link\":\"wifi\"") &&
              json.Contains("\"status\":\"connected\"") && json.Contains("\"seq\":5,\"now\""), "Wi-Fi while paused and uint32 wrap");
        feed.Receive(Signed("4294967294,21,110,110,0,0,7,0"), source, feed.Now + 150);
        Check(feed.Snapshot(5).Contains("\"samples\":[]"), "out-of-order sample ignored");
        feed.Receive(Signed("0,21,120,120,0,0,7,0", Header.Replace("d00f", "beef")), source, feed.Now + 160);
        Check(feed.Snapshot(5).Contains("\"seq\":6,\"now\"") &&
            feed.Snapshot(5).Contains("\"boot\":\"beef1234\",\"tagSeq\":0}"), "tag reboot");
        feed.Pause(false);
        Thread.Sleep(Feed.TimeoutMs + 50);
        feed.Parse(Usb);
        json = feed.Snapshot(6);
        Check(json.Contains("\"link\":\"usb\"") && json.Contains("\"wifiSeen\":false") && json.Contains("\"seq\":7,\"now\""), "USB fallback");
        Check(json.Contains("\"wifiBoot\":\"beef1234\"") && !json.Contains("\"wifiLastReply\":null"), "retain last reply diagnostics when stale");
        feed.State("missing");
        feed.Receive(packet, source, feed.Now);
        Check(feed.Snapshot(7).Contains("\"link\":\"wifi\""), "Wi-Fi without USB");
        feed.Pause(true);
        feed.ResetRadio();
        Check(feed.Snapshot(0).Contains("\"status\":\"paused\"") && feed.Snapshot(0).Contains("\"connected\":false"), "paused without Wi-Fi");
        feed.Close();
        Console.WriteLine("Passed {0} checks. No sockets or serial ports opened.", checks);
        if (Array.IndexOf(args, "--routes") >= 0)
        {
            var active = LocalLan.Active();
            Console.WriteLine("Eligible physical private subnets: {0}", active.Count);
            foreach (var adapter in active) Console.WriteLine("Physical broadcast route: {0}", adapter.CanSend(adapter.Broadcast));
        }
    }
}
