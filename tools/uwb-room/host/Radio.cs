using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

// Pin one identity for this process. Re-read the key and IP hint periodically,
// but restart after switching tags so two devices never share a sample history.
internal static class Pairing
{
    internal static readonly string Folder = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "UwbRoom");

    internal static bool ValidId(string id)
    {
        return id != null && Regex.IsMatch(id, @"\A[A-F0-9]{12}\z");
    }

    internal static string ReadSetting(string file)
    {
        try
        {
            var info = new FileInfo(file);
            if (info.Exists && info.Length <= 256 && (info.Attributes & FileAttributes.ReparsePoint) == 0)
                return File.ReadAllText(info.FullName).Trim();
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return null;
    }

    internal static string Resolve(string folder)
    {
        try
        {
            string identity = Path.Combine(folder, "device.id");
            if (File.Exists(identity) || Directory.Exists(identity))
            {
                var id = (ReadSetting(identity) ?? "").ToUpperInvariant();
                return ValidId(id) ? id : null;
            }
            // Legacy installations paired one tag before device.id existed.
            // Never guess among multiple identities or follow file links.
            string only = null;
            foreach (var file in Directory.EnumerateFiles(folder, "*.key"))
            {
                var id = Path.GetFileNameWithoutExtension(file).ToUpperInvariant();
                if (!ValidId(id) || !Path.GetExtension(file).Equals(".key", StringComparison.OrdinalIgnoreCase) ||
                    (File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0) continue;
                if (only != null) return null;
                only = id;
            }
            return only;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }
}

// Each reply must answer the one outstanding query on its original socket.
// Authentication covers the exact ASCII bytes preceding the final separator.
internal sealed class RadioPacket
{
    internal const int Port = 41915;
    internal int Tag;
    internal uint Boot;
    internal readonly List<Sample> Samples = new List<Sample>(4);
    internal struct Sample
    {
        internal uint Seq, Age;
        internal int Id, Distance, Raw, Rx, Fp, Quality;
    }

    static string Hex(byte[] data)
    {
        return BitConverter.ToString(data).Replace("-", "").ToLowerInvariant();
    }

    internal static byte[] Key(string hex)
    {
        if (hex == null || !Regex.IsMatch(hex, @"\A[0-9a-fA-F]{64}\z")) return null;
        var result = new byte[32];
        for (int i = 0; i < result.Length; ++i)
            result[i] = Convert.ToByte(hex.Substring(2 * i, 2), 16);
        return result;
    }

    internal static string Nonce()
    {
        byte[] random = new byte[8];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(random);
        return Hex(random);
    }

    static string Mac(byte[] key, string text)
    {
        using (var hmac = new HMACSHA256(key)) return Hex(hmac.ComputeHash(Encoding.ASCII.GetBytes(text)));
    }

    internal static byte[] Query(byte[] key, string device, string nonce)
    {
        string body = "UWQ1|" + device + "|" + nonce;
        return Encoding.ASCII.GetBytes(body + "|" + Mac(key, body));
    }

    static bool Unsigned(string field, out uint value)
    {
        return UInt32.TryParse(field, NumberStyles.None, CultureInfo.InvariantCulture, out value);
    }

    static bool Signed(string field, out int value)
    {
        return Int32.TryParse(field, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out value);
    }

    internal static RadioPacket Verify(byte[] key, string device, string nonce, byte[] bytes, int size)
    {
        if (size < 110 || size > 512 || size > bytes.Length || bytes[size - 65] != '|') return null;
        for (int i = 0; i < size; i++) if (bytes[i] < 33 || bytes[i] > 126) return null;
        string body = Encoding.ASCII.GetString(bytes, 0, size - 65);
        if (!body.StartsWith("UWR1|" + device + "|" + nonce + "|", StringComparison.Ordinal)) return null;
        string signature = Mac(key, body);
        int delta = 0;
        for (int i = 0; i < 64; ++i) delta |= bytes[size - 64 + i] ^ signature[i];
        if (delta != 0) return null;
        string[] fields = body.Split('|');
        var packet = new RadioPacket();
        uint id;
        if (fields.Length != 6 || !Unsigned(fields[3], out id) || id > 255 || fields[4].Length != 8 ||
            !UInt32.TryParse(fields[4], NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out packet.Boot))
            return null;
        packet.Tag = (int)id;
        if (fields[5].Length == 0) return packet;
        int seen = 0;
        foreach (string row in fields[5].Split(';'))
        {
            string[] f = row.Split(',');
            Sample s;
            if (f.Length != 8 || !Unsigned(f[0], out s.Seq) || !Signed(f[1], out s.Id) ||
                s.Id < 21 || s.Id > 24 || (seen & (1 << s.Id)) != 0 ||
                !Signed(f[2], out s.Distance) || !Signed(f[3], out s.Raw) ||
                !Signed(f[4], out s.Rx) || !Signed(f[5], out s.Fp) ||
                !Signed(f[6], out s.Quality) || !Unsigned(f[7], out s.Age)) return null;
            seen |= 1 << s.Id;
            if (s.Distance >= 5 && s.Distance <= 10000 && s.Raw >= 5 && s.Raw <= 10000 && s.Age <= 3000)
                packet.Samples.Add(s);
        }
        packet.Samples.Sort((a, b) => b.Age.CompareTo(a.Age));
        return packet;
    }
}

internal sealed class LocalLan
{
    internal readonly IPAddress Local, Broadcast;
    readonly uint network, mask;
    readonly int index;

    static uint Number(IPAddress ip)
    {
        byte[] b = ip.GetAddressBytes();
        return ((uint)b[0] << 24) | ((uint)b[1] << 16) | ((uint)b[2] << 8) | b[3];
    }

    LocalLan(IPAddress local, uint bits, int nic)
    {
        Local = local;
        mask = bits;
        index = nic;
        network = Number(local) & mask;
        uint dest = network | ~mask;
        Broadcast = new IPAddress(new byte[] { (byte)(dest >> 24), (byte)(dest >> 16), (byte)(dest >> 8), (byte)dest });
    }

    internal static LocalLan Create(IPAddress local, IPAddress netmask, int nic)
    {
        if (local == null || netmask == null || local.AddressFamily != AddressFamily.InterNetwork ||
            netmask.AddressFamily != AddressFamily.InterNetwork) return null;
        uint ip = Number(local), bits = Number(netmask);
        // Require a contiguous mask, at least two usable addresses and the entire
        // prefix inside a single RFC 1918 block, including its directed broadcast.
        if (bits >= 0xfffffffeu || (~bits & (~bits + 1u)) != 0 ||
            !(((ip >> 24) == 10 && bits >= 0xff000000u) ||
              ((ip >> 20) == 0xac1 && bits >= 0xfff00000u) ||
              ((ip >> 16) == 0xc0a8 && bits >= 0xffff0000u)) ||
            (ip & ~bits) == 0 || (ip & ~bits) == ~bits) return null;
        return new LocalLan(local, bits, nic);
    }

    internal bool Peer(IPAddress ip)
    {
        return ip != null && ip.AddressFamily == AddressFamily.InterNetwork &&
            (Number(ip) & mask) == network && Number(ip) != network &&
            !ip.Equals(Local) && !ip.Equals(Broadcast);
    }

    internal IPAddress Hint(string text)
    {
        IPAddress ip;
        return !String.IsNullOrEmpty(text) && IPAddress.TryParse(text, out ip) && ip.ToString() == text && Peer(ip) ? ip : null;
    }

    [DllImport("iphlpapi.dll")]
    static extern uint GetBestInterface(uint address, out uint bestIndex);

    internal bool CanSend(IPAddress destination)
    {
        uint best;
        return (Broadcast.Equals(destination) || Peer(destination)) &&
            GetBestInterface(BitConverter.ToUInt32(destination.GetAddressBytes(), 0), out best) == 0 &&
            best == index;
    }

    static HashSet<string> PhysicalAdapters()
    {
        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using (var drivers = Registry.LocalMachine.OpenSubKey(
            @"SYSTEM\CurrentControlSet\Control\Class\{4d36e972-e325-11ce-bfc1-08002be10318}"))
        {
            if (drivers == null) return ids;
            foreach (string name in drivers.GetSubKeyNames())
            {
                if (!Regex.IsMatch(name, @"\A[0-9]{4}\z")) continue;
                using (var driver = drivers.OpenSubKey(name))
                {
                    if (driver == null) continue;
                    // NCF_PHYSICAL, excluding NCF_VIRTUAL and NCF_SOFTWARE_ENUMERATED.
                    object flags = driver.GetValue("Characteristics");
                    string id = driver.GetValue("NetCfgInstanceId") as string;
                    if (flags is int && ((int)flags & 7) == 4 && id != null) ids.Add(id);
                }
            }
        }
        return ids;
    }

    internal static List<LocalLan> Active()
    {
        var result = new List<LocalLan>();
        var physical = PhysicalAdapters();
        foreach (NetworkInterface nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up || !physical.Contains(nic.Id) ||
                (nic.NetworkInterfaceType != NetworkInterfaceType.Ethernet &&
                 nic.NetworkInterfaceType != NetworkInterfaceType.Wireless80211) ||
                !nic.Supports(NetworkInterfaceComponent.IPv4)) continue;
            var properties = nic.GetIPProperties();
            int nicIndex = properties.GetIPv4Properties().Index;
            foreach (var address in properties.UnicastAddresses)
            {
                if (address.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                var lan = Create(address.Address, address.IPv4Mask, nicIndex);
                if (lan != null) result.Add(lan);
            }
        }
        return result;
    }
}

// Link freshness and destination selection are independent. A missed UDP
// reply must neither renew the cached ranges nor erase the last signed peer.
internal sealed class RadioSchedule
{
    internal const int ActiveMs = 100, PollMs = 300, DiscoveryMs = 3000, FastRetryMs = 30000;
    IPAddress peer;
    long verifiedAt, nextUsb, nextFile, nextBroadcast, nextPeer;
    int roundRobin;
    bool preferPeer;

    internal void Verified(IPAddress source, long now)
    {
        peer = source;
        verifiedAt = now;
        preferPeer = true;
    }

    // Keep polling a recently signed peer through brief losses. Never use
    // the fast schedule for broadcasts, hints or an expired connection.
    bool Active(long start, IPAddress destination)
    {
        return peer != null && peer.Equals(destination) && start - verifiedAt < Feed.TimeoutMs;
    }

    internal int Interval(long start, IPAddress destination)
    {
        // A successful discovery is followed by a direct query to the peer.
        return (peer != null && verifiedAt >= start) || Active(start, destination) ? ActiveMs : PollMs;
    }

    internal int ReplyTimeout(long start, IPAddress destination)
    {
        return Active(start, destination) ? ActiveMs : 240;
    }

    static IPAddress Hint(List<LocalLan> networks, string text)
    {
        foreach (var lan in networks)
        {
            var ip = lan.Hint(text);
            if (ip != null) return ip;
        }
        return null;
    }

    // At most one destination per poll. Use alternate slots during recovery
    // for distinct on-link hints and occasional discovery after DHCP changes.
    internal IPAddress Next(long now, List<LocalLan> networks, string usb, string manual)
    {
        if (networks.Count == 0) return null;
        bool onLink = peer != null && networks.Exists(lan => lan.Peer(peer));
        bool fast = onLink && now - verifiedAt < FastRetryMs;
        if (fast && (now - verifiedAt <= Feed.TimeoutMs || preferPeer))
        {
            preferPeer = false;
            return peer;
        }

        IPAddress target = null;
        var first = Hint(networks, usb);
        if (first != null && !first.Equals(peer) && now >= nextUsb)
        {
            target = first;
            nextUsb = now + DiscoveryMs;
        }
        if (target == null && now >= nextFile)
        {
            var other = Hint(networks, manual);
            if (other != null && !other.Equals(peer) && !other.Equals(first))
            {
                target = other;
                nextFile = now + DiscoveryMs;
            }
        }
        if (target == null && now >= nextBroadcast)
        {
            roundRobin %= networks.Count;
            target = networks[roundRobin++].Broadcast;
            nextBroadcast = now + DiscoveryMs;
        }
        if (target != null)
        {
            preferPeer = true;
            return target;
        }
        if (!onLink || (!fast && now < nextPeer)) return null;
        nextPeer = now + DiscoveryMs;
        return peer;
    }
}

// No listening service. Each request uses a short-lived source port bound to an
// eligible physical IPv4 address. The tag always replies to that port.
internal sealed class Radio
{
    readonly string prefix, device;
    readonly Feed feed;
    readonly byte[] buffer = new byte[513];
    List<LocalLan> networks;
    byte[] key;
    string manual;
    RadioSchedule schedule = new RadioSchedule();
    long refreshAt;

    internal Radio(Feed owner, string id)
    {
        if (!Pairing.ValidId(id)) throw new ArgumentException("Expected a paired device");
        feed = owner;
        device = id;
        prefix = Path.Combine(Pairing.Folder, device);
    }

    void Ask(LocalLan lan, IPAddress destination, int timeoutMs)
    {
        if (feed.RadioOff) return;
        try
        {
            using (var socket = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp))
            {
                bool broadcast = destination.Equals(lan.Broadcast);
                socket.EnableBroadcast = broadcast;
                socket.Bind(new IPEndPoint(lan.Local, 0));
                string nonce = RadioPacket.Nonce();
                byte[] query = RadioPacket.Query(key, device, nonce);
                if (feed.RadioOff) return;
                socket.SendTo(query, new IPEndPoint(destination, RadioPacket.Port));
                var elapsed = Stopwatch.StartNew();
                feed.QuerySent(broadcast);
                while (!feed.RadioOff)
                {
                    long remaining = timeoutMs - elapsed.ElapsedMilliseconds;
                    if (remaining <= 0) break;
                    if (!socket.Poll((int)Math.Min(remaining, 40) * 1000, SelectMode.SelectRead)) continue;
                    EndPoint remote = new IPEndPoint(IPAddress.Any, 0);
                    int count = socket.ReceiveFrom(buffer, ref remote);
                    var source = (IPEndPoint)remote;
                    if (source.Port != RadioPacket.Port || !lan.Peer(source.Address) ||
                        (!broadcast && !destination.Equals(source.Address))) { feed.InvalidReply(); continue; }
                    var reply = RadioPacket.Verify(key, device, nonce, buffer, count);
                    if (reply == null) { feed.InvalidReply(); continue; }
                    long rtt = elapsed.ElapsedMilliseconds;
                    long now = feed.Now;
                    schedule.Verified(source.Address, now);
                    feed.Receive(reply, source.Address, now - rtt / 2, rtt);
                    return;
                }
                if (!feed.RadioOff) feed.QueryTimedOut();
            }
        }
        catch (SocketException) { feed.SocketError(); }
    }

    internal void Forget()
    {
        refreshAt = 0;
        schedule = new RadioSchedule();
        if (key != null) Array.Clear(key, 0, key.Length);
        key = null;
        feed.ResetRadio();
    }

    internal int Poll()
    {
        long start = feed.Now;
        if (start >= refreshAt)
        {
            var next = RadioPacket.Key(Pairing.ReadSetting(prefix + ".key"));
            if (next == null || key == null || !System.Collections.StructuralComparisons.StructuralEqualityComparer.Equals(key, next))
                Forget();
            key = next;
            feed.RadioEnabled = key != null;
            if (key == null) return RadioSchedule.DiscoveryMs;
            manual = Pairing.ReadSetting(prefix + ".ip");
            networks = LocalLan.Active();
            refreshAt = start + RadioSchedule.DiscoveryMs;
        }
        if (networks.Count == 0) return RadioSchedule.DiscoveryMs;
        var destination = schedule.Next(start, networks, feed.Hint, manual);
        if (destination != null)
        {
            foreach (var lan in networks)
            {
                if (!lan.CanSend(destination)) continue;
                Ask(lan, destination, schedule.ReplyTimeout(start, destination));
                break;
            }
        }
        long deadline = start + schedule.Interval(start, destination);
        return (int)Math.Max(1L, deadline - feed.Now);
    }
}
