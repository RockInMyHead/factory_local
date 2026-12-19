using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using OpenFactory.Thin;

class ServerTests
{
    static void Check(bool ok, string id) { if (!ok) throw new Exception(id); }

    static async Task Probe(string status, string body, bool success)
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try {
            var url = new Uri("http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port);
            var serve = Task.Run(async () => {
                using (var tcp = await listener.AcceptTcpClientAsync())
                using (var stream = tcp.GetStream()) {
                    var reader = new StreamReader(stream);
                    Check((await reader.ReadLineAsync()).StartsWith("GET /api/health "), "unexpected health path");
                    while (!String.IsNullOrEmpty(await reader.ReadLineAsync())) {}
                    var reply = Encoding.ASCII.GetBytes("HTTP/1.1 " + status +
                        "\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: " + body.Length +
                        "\r\n\r\n" + body);
                    await stream.WriteAsync(reply, 0, reply.Length);
                }
            });
            var message = await Server.Check(url, CancellationToken.None);
            Check((message == null) == success, "health " + status + " " + message);
            await serve;
        } finally { listener.Stop(); }
    }

    static void Main()
    {
        Environment.SetEnvironmentVariable("SCLAD_SERVER_URL", null);
        Uri server;
        Check(Server.Parse(Server.DefaultAddress, out server) && server.AbsoluteUri == "http://sklad.local:3417/", "default");
        Check(Server.Parse("192.0.2.25", out server) && server.Port == 3417, "bare IP");
        Check(Server.Parse("sklad.local/app", out server) && server.Port == 3417, "DNS");
        Check(Server.Parse(" https://sklad.local:8443/login ", out server) && server.Port == 8443, "https");
        Check(Server.SameServer(server, "https://sklad.local:8443/virtual-warehouse"), "navigation");
        foreach (var uri in new[]{"https://sklad.local.bad:8443/", "http://sklad.local:8443", "file:///C:/", "https://sklad.local:8080"})
            Check(!Server.SameServer(server, uri), "blocked " + uri);
        foreach (var uri in new[]{"", "file:///C:/", "http://a:b@x/", "https://x/?token=123", "10.1.2.3:3443", "host:0", "host:99999", "bad server", "https://x/other"})
            Check(!Server.Parse(uri,out server), "invalid " + uri);
        string standard = "{\"ok\":true,\"service\":\"smartspace-api\"}";
        string success = "{\"ok\":true,\"service\":\"smartspace-api\",\"localWarehouse\":true}";
        Probe("200 OK", standard, false).GetAwaiter().GetResult();
        Probe("200 OK", "{\"ok\":true,\"service\":\"smartspace-api\",\"terminalApi\":2}", true).GetAwaiter().GetResult();
        Probe("200 OK", success, true).GetAwaiter().GetResult();
        Probe("200 OK", "{}", false).GetAwaiter().GetResult();
        Probe("200 OK", "<html>Login</html>", false).GetAwaiter().GetResult();
        Probe("503 Unavailable", success, false).GetAwaiter().GetResult();
        Probe("302 Found", success, false).GetAwaiter().GetResult();
        if (Environment.GetEnvironmentVariable("SKLAD_TEMP_PROFILE") == "1") {
            Server.Save(new Uri("https://one.example"));
            Server.Save(new Uri("http://127.0.0.1:3417"));
            Check(Server.ReadAddress().AbsoluteUri == "http://127.0.0.1:3417/", "settings");
        }
        Console.WriteLine("OK: endpoint, address validation, health, error, redirects and profile");
    }
}
