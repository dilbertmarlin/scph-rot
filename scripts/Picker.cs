using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

static class PickerApp
{
    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        string mode = args.Length > 0 ? args[0] : "folder";
        string initialDir = args.Length > 1 ? args[1] : "";
        string outFile = args.Length > 2 ? args[2] : "";

        string chosen = "";

        using (var owner = new Form())
        {
            owner.FormBorderStyle = FormBorderStyle.None;
            owner.ShowInTaskbar = false;
            owner.StartPosition = FormStartPosition.CenterScreen;
            owner.Size = new System.Drawing.Size(1, 1);
            owner.Opacity = 0.01;
            owner.TopMost = true;
            owner.CreateControl();
            // Force SW_SHOWNORMAL (1) so inherited SW_HIDE from a background Node.js runner is completely ignored!
            ShowWindow(owner.Handle, 1);
            SetForegroundWindow(owner.Handle);
            owner.Activate();

            if (mode == "bios")
            {
                using (var dlg = new OpenFileDialog())
                {
                    dlg.Title = "Select PS1 BIOS File (512 KB .bin)";
                    dlg.Filter = "PS1 BIOS (*.bin;*.rom)|*.bin;*.rom|All Files (*.*)|*.*";
                    dlg.RestoreDirectory = true;
                    if (!string.IsNullOrEmpty(initialDir) && Directory.Exists(initialDir))
                    {
                        dlg.InitialDirectory = initialDir;
                    }
                    if (dlg.ShowDialog(owner) == DialogResult.OK)
                    {
                        chosen = dlg.FileName;
                    }
                }
            }
            else
            {
                using (var dlg = new OpenFileDialog())
                {
                    dlg.Title = "Select your PS1 Games Folder (open folder & click Open)";
                    dlg.ValidateNames = false;
                    dlg.CheckFileExists = false;
                    dlg.CheckPathExists = true;
                    dlg.FileName = "Select This Folder";
                    dlg.Filter = "Folders|*.none";
                    dlg.RestoreDirectory = true;
                    if (!string.IsNullOrEmpty(initialDir) && Directory.Exists(initialDir))
                    {
                        dlg.InitialDirectory = initialDir;
                    }
                    if (dlg.ShowDialog(owner) == DialogResult.OK)
                    {
                        chosen = Path.GetDirectoryName(dlg.FileName) ?? "";
                    }
                }
            }
        }

        if (!string.IsNullOrEmpty(outFile))
        {
            File.WriteAllText(outFile, chosen ?? "");
        }
        else if (!string.IsNullOrEmpty(chosen))
        {
            Console.Write(chosen);
        }
    }
}
