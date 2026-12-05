// End-to-end checks on a real phone, all inside one test folder that is removed at the end: a plain adb push (what
// scrcpy's own drag and drop does) leaves the PC's old date and FixMisdated dates it now, for photos and videos;
// DirStamp sees a file land; Pushes sees an adb push while it runs; DropDates dates a drop on its next look.
// Needs a phone connected to adb, and ffmpeg on the PATH for the video test. The adb is the one drag.exe would run
// without --home (BORGES_ADB, else the config.json of BORGES_ANDROID_HOME or %USERPROFILE%\.borges-android).
// Usage: e2e.exe <adb id>
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using BorgesAndroid.Drag;

static class E2E
{
    const string Folder = "/sdcard/DCIM/borges-android-teste/";
    const string Query = "content query --uri content://media/external/file --projection ";
    static int pass, fail;

    static void Test(string name, Action body)
    {
        try { body(); pass++; Console.WriteLine("ok    " + name); }
        catch (Exception e) { fail++; Console.WriteLine("FALHA " + name + " -> " + e.Message); }
    }

    static void Eq<T>(T expected, T actual, string what = "")
    {
        if (!EqualityComparer<T>.Default.Equals(expected, actual))
            throw new Exception((what + " esperado <" + expected + ">, veio <" + actual + ">").Trim());
    }

    static void True(bool ok, string what) { if (!ok) throw new Exception(what); }

    static string MakePng(string dir, string name, Color color, int daysOld)
    {
        string path = Path.Combine(dir, name);
        using (var bmp = new Bitmap(64, 48))
        {
            using (var g = Graphics.FromImage(bmp)) g.Clear(color);
            bmp.Save(path, ImageFormat.Png);
        }
        File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddDays(-daysOld));
        return path;
    }

    // What scrcpy's own drag and drop does: adb push, nothing else.
    static void PlainPush(Phone phone, string local, string remote)
    {
        var info = new ProcessStartInfo(phone.Adb.Exe, WinArg.Join(new[] { "-s", phone.Adb.Serial, "push", local, remote }))
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
        };
        using (var p = Process.Start(info))
        {
            var output = p.StandardOutput.ReadToEndAsync();
            string errors = p.StandardError.ReadToEnd();
            p.WaitForExit();
            output.Wait();
            if (p.ExitCode != 0) throw new Exception("adb push: " + (errors + output.Result).Trim());
        }
    }

    // The file's MediaStore row, or null.
    static MediaItem Find(Phone phone, string path)
    {
        return Content.Parse(phone.Adb.Shell(Query + Content.Projection + " --where " +
            Sh.Quote("_data=" + Sql.Text(Paths.ToStorage(path))))).FirstOrDefault();
    }

    static int RowsUnder(Phone phone, string dir)
    {
        return Content.Parse(phone.Adb.Shell(Query + Content.Projection + " --where " +
            Sh.Quote("_data LIKE " + Sql.LikePrefix(Paths.ToStorage(dir))))).Count;
    }

    static MediaItem WaitIndexed(Phone phone, string remote)
    {
        for (int i = 0; i < 20; i++)
        {
            var item = Find(phone, remote);
            if (item != null && item.Modified > 0) return item;
            Thread.Sleep(500);
        }
        return Find(phone, remote);
    }

    static MediaItem WaitDated(Phone phone, string remote, long notBefore)
    {
        for (int i = 0; i < 20; i++)
        {
            var item = Find(phone, remote);
            if (item != null && item.Modified >= notBefore) return item;
            Thread.Sleep(500);
        }
        return Find(phone, remote);
    }

    static string FindOnPath(string exe)
    {
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try { string p = Path.Combine(dir.Trim(), exe); if (File.Exists(p)) return p; } catch (ArgumentException) { }
        }
        return null;
    }

    static void RemoveFolder(Phone phone)
    {
        phone.Adb.Shell("content delete --uri content://media/external/file --where " +
            Sh.Quote("_data LIKE " + Sql.LikePrefix(Paths.ToStorage(Folder))) + "; rm -rf " + Sh.Quote(Folder) + "; true");
    }

    static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        if (args.Length != 1) { Console.WriteLine("uso: e2e.exe <adb id>"); return 2; }
        string problem;
        string exe = new AdbFinder(Layout.DefaultHome(Environment.GetEnvironmentVariable)).Find(out problem);
        if (problem != null) Console.WriteLine(problem);
        Console.WriteLine("adb: " + exe);
        var phone = new Phone(new Adb(args[0], exe));
        string local = Path.Combine(Path.GetTempPath(), "borges-android-drag-e2e");
        if (Directory.Exists(local)) Directory.Delete(local, true);
        Directory.CreateDirectory(local);
        RemoveFolder(phone);
        Test("Adb.Devices lists this phone as ready", () => True(Adb.Devices(exe).Contains(args[0]), args[0] + " fora de adb devices"));

        Test("A plain adb push brings the PC's old date, and FixMisdated dates it now", () =>
        {
            string b = MakePng(local, "solto.png", Color.FromArgb(10, 10, 10), 30);
            string remoteB = Folder + "solto.png";
            PlainPush(phone, b, remoteB);
            long now = phone.Now();
            Eq(1, phone.FixMisdated(new[] { Folder }, now - 600));
            True(WaitDated(phone, remoteB, now - 120).Modified >= now - 120, "not dated now");
            Eq(0, phone.FixMisdated(new[] { Folder }, phone.Now() - 600), "second pass");
        });
        Test("A file the phone already indexed with the PC's old date is dated now too", () =>
        {
            string c = MakePng(local, "velho.png", Color.FromArgb(200, 30, 30), 30);
            string remoteC = Folder + "velho.png";
            PlainPush(phone, c, remoteC);
            phone.Adb.Shell("am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d " + Sh.Quote(Paths.FileUri(remoteC)) + " > /dev/null");
            var old = WaitIndexed(phone, remoteC);
            long now = phone.Now();
            True(old.Modified > 0 && old.Modified < now - 86400, "expected the PC's old date, got " + old.Modified);
            Eq(1, phone.FixMisdated(new[] { Folder }, now - 600));
            True(WaitDated(phone, remoteC, now - 120).Modified >= now - 120, "still the old date");
        });
        Test("A video is dated now too, and keeps its duration", () =>
        {
            string ffmpeg = FindOnPath("ffmpeg.exe");
            True(ffmpeg != null, "ffmpeg not on PATH");
            string clip = Path.Combine(local, "clipe.mp4");
            var make = new ProcessStartInfo(ffmpeg, "-y -loglevel error -f lavfi -i color=c=0x3366ff:s=160x288:d=2 -pix_fmt yuv420p " + WinArg.Quote(clip))
            {
                UseShellExecute = false, CreateNoWindow = true,
            };
            using (var p = Process.Start(make)) p.WaitForExit();
            File.SetLastWriteTimeUtc(clip, DateTime.UtcNow.AddDays(-30));
            string remote = Folder + "clipe.mp4";
            PlainPush(phone, clip, remote);
            long now = phone.Now();
            Eq(1, phone.FixMisdated(new[] { Folder }, now - 600));
            var item = WaitDated(phone, remote, now - 120);
            True(item.Modified >= now - 120, "not dated now");
            True(item.IsVideo, "not a video");
            True(item.DurationMs >= 1500 && item.DurationMs <= 2500, "duration " + item.DurationMs);
        });
        Test("DirStamp changes when a file lands in the folder", () =>
        {
            string before = phone.DirStamp(new[] { Folder });
            Thread.Sleep(1100);
            PlainPush(phone, MakePng(local, "outro.png", Color.Red, 1), Folder + "outro.png");
            string after = phone.DirStamp(new[] { Folder });
            True(before.Length > 0 && before != after, "stamp did not change: " + before);
        });
        Test("Pushes.Running sees an adb push while it runs", () =>
        {
            string big = Path.Combine(local, "grande.bin");
            var bytes = new byte[20 * 1024 * 1024];
            new Random(1).NextBytes(bytes);
            File.WriteAllBytes(big, bytes);
            var push = Task.Run(() => PlainPush(phone, big, Folder + "grande.bin"));
            bool seen = false;
            while (!push.IsCompleted && !seen) seen = Pushes.Running();
            push.Wait();
            True(seen, "no adb push seen while ours ran");
        });
        Test("DropDates dates a drop on its next look, once", () =>
        {
            string dir = Folder + "solto/";
            var dates = new DropDates(phone, dir, phone.Adb.Serial, () => false, Thread.Sleep);
            Eq(0, dates.Look(), "folder not there yet");
            string remote = dir + "foto.png";
            PlainPush(phone, MakePng(local, "foto.png", Color.FromArgb(40, 160, 90), 30), remote);
            long now = phone.Now();
            Eq(1, dates.Look(), "the drop");
            True(WaitDated(phone, remote, now - 120).Modified >= now - 120, "not dated now");
            Eq(0, dates.Look(), "nothing new");
        });

        RemoveFolder(phone);
        Test("cleanup left nothing behind", () =>
        {
            Eq(0, RowsUnder(phone, Folder), "rows");
            Eq("gone", phone.Adb.Shell("[ -e " + Sh.Quote(Folder) + " ] && echo there || echo gone").Trim());
        });
        try { Directory.Delete(local, true); } catch (IOException) { }
        Console.WriteLine();
        Console.WriteLine(pass + " ok, " + fail + " falharam");
        return fail == 0 ? 0 : 1;
    }
}
