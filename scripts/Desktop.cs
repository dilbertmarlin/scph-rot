using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

// These are immutable upstream builds. When updating, check the Node release
// SHASUMS256.txt and the distrib.app manifest for dev-win-x64 build 1055.
// The manifest's "key" is not SHA-256; hash the actual ZIP independently.
internal sealed class PortableSetup {
    const string NodeVersion = "v24.24.0";
    const string NodeUrl = "https://nodejs.org/dist/" + NodeVersion + "/win-x64/node.exe";
    const string NodeHash = "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e";
    const string ReduxUrl = "https://distrib.app/storage/assets/aba/e03/131/3a756af1d5dc0acd8df3204856cf08065e57d3bad56ee9fc7c68e94/pcsx-redux-nightly-34369.20261214.1-x64.zip";
    const string ReduxHash = "d80c442aa3f3306f675ae3f8af8e83250c627a992da6ce1a3069d301c7849c0c";

    readonly string runtime, emulator;
    internal readonly string Node;
    internal readonly bool InstallNode, InstallRedux;

    internal PortableSetup(string root, string customExe) {
        runtime = Path.Combine(root, "runtime");
        Node = Path.Combine(runtime, "node-" + NodeVersion, "node.exe");
        InstallNode = !File.Exists(Node);
        emulator = Path.Combine(root, "emulator");
        if (!String.IsNullOrEmpty(customExe)) {
            if (!File.Exists(Path.Combine(root, customExe)))
                throw new IOException("PCSX_REDUX points to a missing file. Correct or clear the override and reopen the studio.");
        } else if (!File.Exists(Path.Combine(emulator, "pcsx-redux.exe"))) {
            if (Directory.Exists(emulator) && Directory.GetFileSystemEntries(emulator).Length > 0)
                throw new IOException("The emulator folder has files but no pcsx-redux.exe. Back it up and move it aside, or finish installing PCSX-Redux there.");
            InstallRedux = true;
        }
    }

    internal string Prompt() {
        if (!InstallNode && !InstallRedux) return null;
        return "Download these components into the extracted studio folder?\n\n"
            + (InstallNode ? "Node.js " + NodeVersion + " from nodejs.org (91 MB)\n" : "")
            + (InstallRedux ? "PCSX-Redux x64 from distrib.app (51 MB)\n" : "")
            + "\nSCPH-ROT checks each download before using it. Nothing is installed system-wide.";
    }

    internal static void Verify(string path, string expected) {
        using (var file = File.OpenRead(path))
        using (var hash = SHA256.Create()) {
            string actual = BitConverter.ToString(hash.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
            if (actual != expected)
                throw new InvalidDataException("SHA-256 verification failed for " + Path.GetFileName(path) + ". The file was not used.");
        }
    }

    static async Task Download(string component, string url, string dest, string hash, Action<string> status, CancellationToken cancel) {
        status("Downloading " + component + "...");
        using (var web = new WebClient())
        using (cancel.Register(web.CancelAsync)) {
            web.Headers[HttpRequestHeader.UserAgent] = "SCPH-ROT";
            web.DownloadProgressChanged += (s, e) => status("Downloading " + component + "    " + (e.BytesReceived / 1000000) + " MB");
            cancel.ThrowIfCancellationRequested();
            await web.DownloadFileTaskAsync(new Uri(url), dest);
        }
        status("Checking " + component + "...");
        await Task.Run(() => Verify(dest, hash), cancel);
        cancel.ThrowIfCancellationRequested();
    }

    internal async Task Prepare(Action<string> status, CancellationToken cancel) {
        if (!InstallNode) {
            status("Checking portable Node.js...");
            try { await Task.Run(() => Verify(Node, NodeHash), cancel); }
            catch (InvalidDataException) {
                throw new InvalidDataException("Portable Node.js failed verification. Move this file aside and reopen the studio to download a fresh copy.\n\n" + Node);
            }
        }
        if (!InstallNode && !InstallRedux) return;
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        var work = Directory.CreateDirectory(Path.Combine(runtime, "setup-" + Guid.NewGuid().ToString("N")));
        try {
            if (InstallNode) {
                string exe = Path.Combine(work.FullName, "node.exe");
                await Download("Node.js", NodeUrl, exe, NodeHash, status, cancel);
                Directory.CreateDirectory(Path.GetDirectoryName(Node));
                File.Move(exe, Node);
            }
            if (InstallRedux) {
                string zip = Path.Combine(work.FullName, "pcsx-redux.zip");
                await Download("PCSX-Redux", ReduxUrl, zip, ReduxHash, status, cancel);
                status("Extracting PCSX-Redux...");
                string stage = Path.Combine(work.FullName, "emulator");
                await Task.Run(() => ZipFile.ExtractToDirectory(zip, stage), cancel);
                foreach (string file in new[] { "pcsx-redux.exe", "pcsx-redux.main", "openbios.bin" })
                    if (!File.Exists(Path.Combine(stage, file))) throw new InvalidDataException("Missing " + file + " in the emulator download.");
                cancel.ThrowIfCancellationRequested();
                // Never merge an archive over user files. Delete only if still empty.
                if (Directory.Exists(emulator)) Directory.Delete(emulator, false);
                Directory.Move(stage, emulator);
            }
        } finally {
            try { work.Delete(true); } catch (IOException) { }
        }
    }
}

internal sealed class StudioWindow : Form {
    readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    readonly Label status = new Label();
    readonly Button open = new Button();
    readonly CancellationTokenSource cancel = new CancellationTokenSource();
    readonly System.Windows.Forms.Timer attention = new System.Windows.Forms.Timer();
    Process host;
    string url;
    bool running;

    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        // One window per installation and user session, even during setup.
        string folder = AppDomain.CurrentDomain.BaseDirectory.ToUpperInvariant();
        string name;
        using (var hash = SHA256.Create())
            name = @"Local\SCPH-ROT-" + BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(folder)));
        bool first;
        using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, name, out first)) {
            if (!first) { signal.Set(); return; }
            using (var app = new StudioWindow(signal)) Application.Run(app);
        }
    }

    StudioWindow(EventWaitHandle signal) {
        Text = "SCPH-ROT";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(24, 26, 37);
        ForeColor = Color.White;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(424, 200);
        Font = new Font("Segoe UI", 10);
        var accent = Color.FromArgb(39, 229, 200);
        Controls.Add(new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Bounds = new Rectangle(22, 21, 36, 36) });
        Controls.Add(new Label { Text = "SCPH-ROT", AutoSize = true, Font = new Font("Segoe UI", 17, FontStyle.Bold), Location = new Point(66, 22) });
        status.Bounds = new Rectangle(22, 72, 382, 54);
        status.ForeColor = accent;
        status.Text = "Preparing the studio...";
        Controls.Add(status);
        open.Enabled = false;
        open.BackColor = accent;
        open.ForeColor = BackColor;
        AddButton(open, 22, 132, "Open studio", () => Launch(url));
        AddButton(new Button(), 164, 98, "Guide", () => Launch(Path.Combine(root, "Guide.html")));
        AddButton(new Button(), 272, 130, "Stop studio", Close);
        attention.Interval = 350;
        attention.Tick += (s, e) => {
            if (!signal.WaitOne(0)) return;
            WindowState = FormWindowState.Normal;
            Activate();
        };
        attention.Start();
        Shown += async (s, e) => await RunStudio();
        FormClosing += RequestStop;
        FormClosed += (s, e) => { attention.Dispose(); cancel.Dispose(); };
    }

    void AddButton(Button button, int x, int width, string label, Action click) {
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderColor = Color.FromArgb(77, 84, 102);
        button.Text = label;
        button.Bounds = new Rectangle(x, 138, width, 40);
        button.Click += (s, e) => click();
        Controls.Add(button);
    }

    void Launch(string target) {
        try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); }
        catch (Exception) { MessageBox.Show(this, "Open this address in a browser.\n\n" + target, Text); }
    }

    internal static Process StartHost(string node, string root) {
        var info = new ProcessStartInfo(node, @"scripts\desktop-host.js") {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8
        };
        // Use the pinned runtime without globally configured preload scripts.
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        var process = Process.Start(info);
        process.BeginErrorReadLine();
        return process;
    }

    void RequestStop(object sender, FormClosingEventArgs e) {
        if (!running) return;
        e.Cancel = true;
        if (cancel.IsCancellationRequested) return;
        if (url != null && e.CloseReason == CloseReason.UserClosing &&
            MessageBox.Show(this, "Save your work and close PCSX-Redux first. Stopping the studio leaves the browser and emulator windows open.\n\nStop the studio now?",
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        cancel.Cancel();
        open.Enabled = false;
        status.Text = "Stopping...";
        if (host != null && !host.HasExited) {
            host.StandardInput.Close();
            try { if (!host.WaitForExit(2500)) host.Kill(); }
            catch (InvalidOperationException) { /* Exited during the wait. */ }
        }
    }

    async Task RunStudio() {
        running = true;
        try {
            if (!File.Exists(Path.Combine(root, "scripts", "desktop-host.js")) || !File.Exists(Path.Combine(root, "server.js")))
                throw new IOException("Extract the entire ZIP to a writable folder, then double-click SCPH-ROT.exe inside it.");
            var setup = new PortableSetup(root, Environment.GetEnvironmentVariable("PCSX_REDUX"));
            var prompt = setup.Prompt();
            if (prompt != null && MessageBox.Show(this, prompt, "SCPH-ROT setup", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return;
            await setup.Prepare(text => status.Text = text, cancel.Token);
            cancel.Token.ThrowIfCancellationRequested();
            status.Text = "Starting the studio...";
            host = StartHost(setup.Node, root);
            string line;
            while ((line = await host.StandardOutput.ReadLineAsync()) != null) {
                if (cancel.IsCancellationRequested) continue;
                if (line.StartsWith("SCPH_ERROR ")) throw new IOException(line.Substring(11));
                int port;
                if (url == null && line.StartsWith("SCPH_READY ") && Int32.TryParse(line.Substring(11), out port) && port >= 1 && port <= 65535) {
                    url = "http://127.0.0.1:" + port;
                    status.Text = "Studio running at " + url + "\nKeep this window open while you work.";
                    open.Enabled = true;
                    Launch(url);
                }
            }
            if (!cancel.IsCancellationRequested) throw new IOException("The studio stopped unexpectedly. Run launch.bat with Node.js installed to see details.");
        } catch (Exception error) {
            if (!cancel.IsCancellationRequested) MessageBox.Show(this, error.Message, "SCPH-ROT", MessageBoxButtons.OK, MessageBoxIcon.Error);
        } finally {
            if (host != null) host.Dispose();
            running = false;
            Close();
        }
    }
}
