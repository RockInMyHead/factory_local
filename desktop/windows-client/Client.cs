using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Умный склад")]
[assembly: AssemblyCompany("Open Factory")]
[assembly: AssemblyProduct("Умный склад · Клиент")]
[assembly: AssemblyVersion("1.0.1.0")]
[assembly: AssemblyFileVersion("1.0.1.0")]

namespace OpenFactory.Thin
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool created;
            using (var instance = new Mutex(true, @"Local\OpenFactory.WarehouseClient", out created)) {
                if (!created) {
                    MessageBox.Show("Склад уже открыт. Перейдите к нему на панели задач.", "Умный склад");
                    return;
                }
                try {
                    CoreWebView2Environment.SetLoaderDllFolderPath(AppDomain.CurrentDomain.BaseDirectory);
                    Application.Run(new Warehouse());
                } catch (Exception e) {
                    MessageBox.Show("Не удалось запустить клиент. " + e.Message, "Умный склад",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            }
        }
    }

    internal sealed class Warehouse : Form
    {
        static readonly Color Ink = Color.FromArgb(22, 41, 67);
        static readonly Color Muted = Color.FromArgb(78, 97, 126);
        static readonly Color Blue = Color.FromArgb(37, 99, 235);
        readonly Panel connectPane = new Panel();
        readonly TextBox address = new TextBox();
        readonly Button connect = new Button();
        readonly Label note = new Label();
        readonly LinkLabel back = new LinkLabel();
        readonly StatusStrip bar = new StatusStrip();
        readonly ToolStripStatusLabel serverLabel = new ToolStripStatusLabel();
        readonly CancellationTokenSource stop = new CancellationTokenSource();
        WebView2 view;
        Uri current;
        bool busy, closing;
        bool loaded;
        bool maximize = true;

        public Warehouse()
        {
            Text = "Умный склад";
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(556, 402);
            MinimumSize = new Size(520, 414);
            BackColor = Color.FromArgb(241, 245, 251);
            Font = new Font("Segoe UI", 10);
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            connectPane.Dock = DockStyle.Fill;
            var card = new Panel { Size = new Size(458, 344), BackColor = Color.White };
            connectPane.Resize += delegate {
                card.Left = Math.Max(0, (connectPane.Width - card.Width) / 2);
                card.Top = Math.Max(0, (connectPane.Height - card.Height) / 2);
            };
            connectPane.Controls.Add(card);
            var logo = new PictureBox { Image = new Bitmap(typeof(Warehouse).Assembly.GetManifestResourceStream("logo.jpg")),
                SizeMode = PictureBoxSizeMode.Zoom, Bounds = new Rectangle(28, 24, 55, 55) };
            card.Controls.Add(logo);
            card.Controls.Add(Title("Умный склад", 93, 26, 320, 33, 17, Ink, FontStyle.Bold));
            card.Controls.Add(Title("Open Factory", 95, 59, 300, 24, 10, Muted));
            card.Controls.Add(Title("Адрес сервера склада", 33, 103, 388, 23, 10, Ink, FontStyle.Bold));
            address.Bounds = new Rectangle(35, 133, 388, 33);
            address.Font = new Font("Segoe UI", 13);
            address.ForeColor = Ink;
            address.MaxLength = 512;
            card.Controls.Add(address);
            note.Bounds = new Rectangle(33, 176, 394, 51);
            note.Font = new Font("Segoe UI", 9.5f);
            card.Controls.Add(note);
            connect.Text = "Подключиться";
            connect.Bounds = new Rectangle(35, 236, 388, 44);
            connect.FlatStyle = FlatStyle.Flat;
            connect.FlatAppearance.BorderSize = 0;
            connect.BackColor = Blue;
            connect.ForeColor = Color.White;
            connect.Font = new Font("Segoe UI", 11, FontStyle.Bold);
            connect.Cursor = Cursors.Hand;
            connect.Click += async delegate { await Connect(); };
            card.Controls.Add(connect);
            back.Bounds = new Rectangle(35, 288, 388, 38);
            back.LinkColor = Blue;
            back.TextAlign = ContentAlignment.MiddleCenter;
            back.Text = "Вернуться на склад";
            back.LinkClicked += delegate { ShowWorkspace(); };
            card.Controls.Add(back);
            serverLabel.Spring = true;
            serverLabel.TextAlign = ContentAlignment.MiddleLeft;
            bar.Items.Add(serverLabel);
            var settings = new ToolStripStatusLabel("Сменить сервер") { IsLink = true, LinkColor = Blue };
            settings.Click += delegate { ShowConnection(null); };
            bar.Items.Add(settings);
            bar.SizingGrip = false;
            bar.BackColor = Color.White;
            bar.ForeColor = Muted;
            bar.Padding = new Padding(12, 3, 14, 3);
            bar.Visible = false;
            Controls.Add(connectPane);
            Controls.Add(bar);
            FormClosing += delegate { closing = true; stop.Cancel(); };
            Shown += async delegate {
                Uri saved = null;
                try { saved = Server.ReadAddress(); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                address.Text = saved == null ? Server.DefaultAddress : saved.GetLeftPart(UriPartial.Authority);
                ShowConnection(null);
                if (saved != null) await Connect();
            };
        }

        static Label Title(string text, int x, int y, int w, int h, float size, Color color,
            FontStyle style = FontStyle.Regular)
        {
            return new Label { Text = text, ForeColor = color, Font = new Font("Segoe UI", size, style),
                Bounds = new Rectangle(x, y, w, h) };
        }

        void ShowConnection(string error)
        {
            if (closing) return;
            bar.Visible = false;
            if (view != null) view.Visible = false;
            connectPane.Visible = true;
            connectPane.BringToFront();
            Text = "Умный склад";
            if (current != null && error == null) address.Text = current.GetLeftPart(UriPartial.Authority);
            note.ForeColor = error == null ? Muted : Color.FromArgb(173, 46, 42);
            note.Text = error ?? "Подключитесь к сети предприятия. Адрес сохранится на этом компьютере.";
            connect.Text = error == null ? "Подключиться" : "Повторить подключение";
            address.Enabled = connect.Enabled = true;
            back.Visible = loaded;
            AcceptButton = connect;
            address.Focus();
            address.SelectAll();
            busy = false;
        }

        void ShowWorkspace()
        {
            if (closing || view == null || current == null) return;
            connectPane.Visible = false;
            AcceptButton = null;
            Text = "Умный склад";
            serverLabel.Text = "Сервер   " + current.Authority;
            bar.Visible = true;
            if (maximize) {
                WindowState = FormWindowState.Maximized;
                maximize = false;
            }
            view.Visible = true;
            view.Focus();
            busy = false;
        }

        async Task Connect()
        {
            if (busy || closing) return;
            Uri target;
            if (!Server.Parse(address.Text, out target)) {
                ShowConnection("Введите IP или имя сервера склада. Например, " + Server.DefaultAddress + ".");
                return;
            }
            if (loaded && target == current) { ShowWorkspace(); return; }
            if (loaded && MessageBox.Show(this, "При смене сервера несохранённые изменения могут потеряться. Перейти на другой склад?",
                    "Умный склад", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            busy = true;
            back.Visible = false;
            address.Enabled = connect.Enabled = false;
            note.ForeColor = Muted;
            note.Text = "Проверяем связь со складом…";
            try {
                string error = await Server.Check(target, stop.Token);
                if (closing) return;
                if (error != null) { ShowConnection(error); return; }
                if (view == null) {
                    note.Text = "Открываем склад…";
                    await CreateView();
                }
                if (closing) return;
                loaded = false;
                current = target;
                view.CoreWebView2.Navigate(new Uri(target, "/app").AbsoluteUri);
            } catch (WebView2RuntimeNotFoundException) {
                ResetView();
                ShowConnection("Установите Microsoft Edge WebView2 Runtime x64 и снова откройте клиент.");
            } catch (Exception ex) {
                ResetView();
                ShowConnection("Не удалось открыть окно склада. " + ex.Message);
            }
        }

        void ResetView()
        {
            loaded = false;
            if (view != null) { view.Dispose(); view = null; }
        }

        async Task CreateView()
        {
            Directory.CreateDirectory(Server.Profile);
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Server.Profile, "WebView2"));
            if (closing) return;
            var browser = new WebView2 { Dock = DockStyle.Fill };
            view = browser;
            Controls.Add(browser);
            browser.SendToBack();
            // Reserve space for the status strip before docking the warehouse view.
            bar.SendToBack();
            await browser.EnsureCoreWebView2Async(environment);
            if (closing) return;
            var core = browser.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.NavigationStarting += (sender, args) => {
                if (!Server.SameServer(current, args.Uri)) {
                    args.Cancel = true;
                    if (busy) ShowConnection("Сервер перенаправил на другой адрес. Проверьте адрес склада.");
                }
            };
            core.NewWindowRequested += (sender, args) => {
                // QR and barcode print windows start as an empty document.
                if (args.Uri != "about:blank" && !Server.SameServer(current, args.Uri)) args.Handled = true;
            };
            core.NavigationCompleted += (sender, args) => {
                if (closing || browser != view) return;
                if (!args.IsSuccess && args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                if (!args.IsSuccess || args.HttpStatusCode >= 400) {
                    loaded = false;
                    ShowConnection("Не удалось загрузить склад. Проверьте подключение и повторите попытку.");
                    return;
                }
                if (!Server.SameServer(current, core.Source)) return;
                loaded = true;
                if (!busy) return;
                ShowWorkspace();
                try { Server.Save(current); }
                catch (Exception) { serverLabel.Text += "   ·   Не удалось сохранить адрес"; }
            };
            core.ProcessFailed += (sender, args) => {
                if (args.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited &&
                    args.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited) return;
                BeginInvoke(new Action(() => {
                    if (closing || browser != view) return;
                    ResetView();
                    ShowConnection("Окно склада закрылось. Повторите подключение.");
                }));
            };
        }
    }
}
