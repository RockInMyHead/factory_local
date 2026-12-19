using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace OpenFactory.Thin
{
    internal static class Server
    {
        internal static readonly string DefaultAddress = Environment.GetEnvironmentVariable("SCLAD_SERVER_URL") ?? "sklad.local:3417";
        internal static readonly string Profile = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "OpenFactory", "WarehouseClient");
        static readonly string Settings = Path.Combine(Profile, "server.txt");
        static readonly HttpClient Client = new HttpClient(new HttpClientHandler {
            AllowAutoRedirect = false, UseCookies = false, UseProxy = false
        }) { Timeout = TimeSpan.FromSeconds(6), MaxResponseContentBufferSize = 65536 };

        public static bool Parse(string input, out Uri server)
        {
            server = null;
            string value = (input ?? "").Trim();
            if (value.Length == 0 || value.Length > 512 || value.IndexOfAny(new[] {'@', '?', '#', '\\', '\r', '\n'}) >= 0)
                return false;
            bool bare = !value.Contains("://");
            if (bare) {
                string authority = value.Split('/')[0];
                if (authority.LastIndexOf(':') <= authority.LastIndexOf(']'))
                    value = authority + ":3417" + value.Substring(authority.Length);
                value = "http://" + value;
            }
            Uri url;
            if (!Uri.TryCreate(value, UriKind.Absolute, out url) ||
                (url.Scheme != "http" && url.Scheme != "https") || url.UserInfo != "" ||
                url.HostNameType == UriHostNameType.Unknown || url.Port <= 0 || url.Port == 3443)
                return false;
            string path = url.AbsolutePath.TrimEnd('/');
            if (path != "" && path != "/app" && path != "/login" && path != "/tsd") return false;
            server = new Uri(url.GetLeftPart(UriPartial.Authority));
            return true;
        }

        public static bool SameServer(Uri server, string destination)
        {
            Uri url;
            return server != null && Uri.TryCreate(destination, UriKind.Absolute, out url)
                && url.UserInfo == "" && server.Scheme == url.Scheme && server.IdnHost == url.IdnHost
                && server.Port == url.Port;
        }

        public static Uri ReadAddress()
        {
            Uri url;
            return File.Exists(Settings) && Parse(File.ReadAllText(Settings), out url) ? url : null;
        }

        public static void Save(Uri server)
        {
            Directory.CreateDirectory(Profile);
            string temporary = Settings + ".tmp";
            File.WriteAllText(temporary, server.GetLeftPart(UriPartial.Authority));
            if (File.Exists(Settings)) File.Replace(temporary, Settings, null);
            else File.Move(temporary, Settings);
        }

        public static async Task<string> Check(Uri server, CancellationToken cancel)
        {
            try {
                using (var request = new HttpRequestMessage(HttpMethod.Get, new Uri(server, "/api/health"))) {
                    request.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true };
                    using (var response = await Client.SendAsync(request, cancel)) {
                        if ((int)response.StatusCode == 503)
                            return "Сервер отвечает, но склад пока не готов. Проверьте PostgreSQL на сервере.";
                        if (!response.IsSuccessStatusCode)
                            return "По этому адресу склад не ответил. Проверьте адрес и порт сервера.";
                        var data = new JavaScriptSerializer().DeserializeObject(
                            await response.Content.ReadAsStringAsync()) as Dictionary<string, object>;
                        object service, ready;
                        if (data == null || !data.TryGetValue("service", out service) || !Equals(service, "smartspace-api"))
                            return "Здесь нет сервера «Умного склада». Проверьте адрес и порт.";
                        if (!data.TryGetValue("ok", out ready) || !Equals(ready, true))
                            return "Сервер склада пока не готов. Повторите подключение позже.";
                        object local, terminal;
                        // Earlier local installations advertised only the terminal API version.
                        if (data.TryGetValue("localWarehouse", out local) ? !Equals(local, true) :
                            !data.TryGetValue("terminalApi", out terminal) || !Equals(terminal, 2))
                            return "Сервер не подтвердил локальную версию склада. Проверьте адрес и сборку.";
                        return null;
                    }
                }
            } catch (TaskCanceledException) {
                return "Нет ответа от склада. Проверьте сеть и адрес сервера.";
            } catch (HttpRequestException) {
                return "Не удалось связаться со складом. Проверьте сеть, адрес и порт сервера.";
            } catch (Exception) {
                return "Сервер вернул неожиданный ответ. Проверьте адрес склада.";
            }
        }
    }
}
