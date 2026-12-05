// Unit tests of the pure logic: MediaStore rows and queries, shell and SQL quoting, scrcpy and adb command lines,
// drag.exe's command line and folders, which adb it runs, and what DropDates does on each look. Expected values are
// hand-derived literals. No phone, no adb, no files: the environment and the disk are pretend ones.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using BorgesAndroid.Drag;

static class Unit
{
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

    static void EqSeq<T>(IEnumerable<T> expected, IEnumerable<T> actual)
    {
        var e = expected.ToList();
        var a = (actual ?? Enumerable.Empty<T>()).ToList();
        if (!e.SequenceEqual(a))
            throw new Exception("esperado [" + string.Join(" | ", e) + "], veio [" + string.Join(" | ", a) + "]");
    }

    static void True(bool ok, string what)
    {
        if (!ok) throw new Exception(what);
    }

    static void Throws<E>(Action body, string what) where E : Exception
    {
        try { body(); }
        catch (E) { return; }
        throw new Exception(what + ": sem " + typeof(E).Name);
    }

    // An environment with these name, value pairs and nothing else.
    static Func<string, string> Env(params string[] pairs)
    {
        var vars = new Dictionary<string, string>();
        for (int i = 0; i + 1 < pairs.Length; i += 2) vars[pairs[i]] = pairs[i + 1];
        return name => vars.ContainsKey(name) ? vars[name] : null;
    }

    // A pretend PC for AdbFinder: environment variables, and the files that exist with their text.
    sealed class FakePc
    {
        public readonly Dictionary<string, string> Vars = new Dictionary<string, string>();
        public readonly Dictionary<string, string> Files = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        public AdbFinder Finder(string home)
        {
            return new AdbFinder(home)
            {
                Env = name => Vars.ContainsKey(name) ? Vars[name] : null,
                Exists = path => Files.ContainsKey(path),
                Read = path => Files[path],
            };
        }
    }

    // A pretend phone: the push folder's stamp, the phone's clock, and the `since` of every FixMisdated.
    sealed class FakePhone : IDropPhone
    {
        public string Stamp = "s1";
        public long Clock = 100000;
        public int Dated = 1;
        public Exception Fail;
        public List<string> Dirs;
        public readonly List<long> Fixes = new List<long>();

        public string DirStamp(IEnumerable<string> dirs) { Dirs = dirs.ToList(); return Stamp; }
        public int FixMisdated(IEnumerable<string> dirs, long since) { if (Fail != null) throw Fail; Fixes.Add(since); return Dated; }
        public long Now() { return Clock; }
    }

    static int Main()
    {
        Console.OutputEncoding = System.Text.Encoding.UTF8;

        // ---- Content.Parse: rows printed by `content query`
        Test("Parse reads every column, NULL as zero", () =>
        {
            var rows = Content.Parse(
                "Row: 0 _id=1000234449, media_type=1, _size=NULL, date_added=1796363158, date_modified=NULL, duration=NULL, _data=/storage/emulated/0/Download/probe ção x.png\n" +
                "Row: 1 _id=1000234450, media_type=3, _size=52113, date_added=1796363190, date_modified=1796363197, duration=2000, _data=/storage/emulated/0/Download/a, b=c.mp4\n");
            Eq(2, rows.Count, "rows");
            Eq(1000234449L, rows[0].Id); Eq(false, rows[0].IsVideo); Eq(0L, rows[0].Size);
            Eq(1796363158L, rows[0].Added); Eq(0L, rows[0].Modified); Eq(0L, rows[0].DurationMs);
            Eq("/storage/emulated/0/Download/probe ção x.png", rows[0].Path);
            Eq("probe ção x.png", rows[0].Name);
            Eq(true, rows[1].IsVideo); Eq(52113L, rows[1].Size); Eq(1796363197L, rows[1].Modified); Eq(2000L, rows[1].DurationMs);
            Eq("a, b=c.mp4", rows[1].Name);
        });
        Test("Parse: no result, CRLF and broken rows", () =>
        {
            Eq(0, Content.Parse("No result found.\n").Count, "no result");
            var crlf = Content.Parse("Row: 0 _id=5, media_type=1, _size=10, date_added=1, date_modified=2, duration=NULL, _data=/x/y.jpg\r\n");
            Eq(1, crlf.Count, "crlf");
            Eq("/x/y.jpg", crlf[0].Path);
            Eq(0, Content.Parse("Row: 0 _id=abc\nRow: 1 _id=7, media_type=1\n").Count, "broken");
        });

        // ---- quoting
        Test("Sh.Quote", () =>
        {
            Eq("'abc'", Sh.Quote("abc"));
            Eq("'it'\\''s'", Sh.Quote("it's"));
            Eq("''", Sh.Quote(""));
        });
        Test("Sql.Text and Sql.LikePrefix", () =>
        {
            Eq("'it''s'", Sql.Text("it's"));
            Eq("'/storage/emulated/0/Download/arr\\_t/%' ESCAPE '\\'", Sql.LikePrefix("/storage/emulated/0/Download/arr_t/"));
            Eq("'/a/100\\%\\\\b/%' ESCAPE '\\'", Sql.LikePrefix("/a/100%\\b/"));
        });
        Test("Paths.FileUri percent-encodes every segment", () =>
        {
            Eq("file:///sdcard/Download/a%20%231%20%C3%A7%C3%A3o%27s.png", Paths.FileUri("/sdcard/Download/a #1 ção's.png"));
            Eq("file:///sdcard/Download/plain-name_1.~x", Paths.FileUri("/sdcard/Download/plain-name_1.~x"));
        });
        Test("Paths.ToStorage and Paths.Dir", () =>
        {
            Eq("/storage/emulated/0/Download/", Paths.ToStorage("/sdcard/Download/"));
            Eq("/storage/emulated/0/DCIM/x", Paths.ToStorage("/storage/emulated/0/DCIM/x"));
            Eq("/storage/emulated/0/Pictures/", Paths.ToStorage("/storage/self/primary/Pictures/"));
            Eq("/data/local/tmp/", Paths.ToStorage("/data/local/tmp/"));
            Eq("/sdcard/DCIM/PC/", Paths.Dir("/sdcard/DCIM/PC"));
            Eq("/sdcard/DCIM/PC/", Paths.Dir("/sdcard/DCIM/PC/"));
        });

        // ---- the commands sent to the phone's shell
        Test("MisdatedSql: media that arrived under the push folders since then, with no date or one older than its arrival", () =>
        {
            Eq("media_type IN (1,3) AND date_added >= 1700000000 AND (date_modified IS NULL OR date_modified < date_added - 60)" +
               " AND (_data LIKE '/storage/emulated/0/Download/%' ESCAPE '\\' OR _data LIKE '/storage/emulated/0/DCIM/PC/%' ESCAPE '\\')",
               Content.MisdatedSql(new[] { "/sdcard/Download/", "/sdcard/DCIM/PC" }, 1700000000));
        });
        Test("MisdatedCommand", () =>
        {
            var dirs = new[] { "/sdcard/Download/" };
            Eq("content query --uri content://media/external/file --projection _id:media_type:_size:date_added:date_modified:duration:_data --where " +
               Sh.Quote(Content.MisdatedSql(dirs, 5)), Content.MisdatedCommand(dirs, 5));
        });
        Test("IndexCommand touches, then asks the scanner for each file", () =>
        {
            Eq("touch -c '/sdcard/Download/a b.png' '/sdcard/Download/c'\\''d.mp4'" +
               "; am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d 'file:///sdcard/Download/a%20b.png' > /dev/null" +
               "; am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d 'file:///sdcard/Download/c%27d.mp4' > /dev/null",
               Content.IndexCommand(new[] { "/sdcard/Download/a b.png", "/sdcard/Download/c'd.mp4" }));
        });

        // ---- scrcpy and adb command lines
        Test("WinArg.Quote and ScrcpyArgs.Split round trip", () =>
        {
            Eq("abc", WinArg.Quote("abc"));
            Eq("\"a b\"", WinArg.Quote("a b"));
            Eq("\"\"", WinArg.Quote(""));
            Eq("\"a\\\"b\"", WinArg.Quote("a\"b"));
            Eq("C:\\dir\\", WinArg.Quote("C:\\dir\\"));
            Eq("\"C:\\my dir\\\\\"", WinArg.Quote("C:\\my dir\\"));
            var args = new[] { "shell", "content query --where 'a = \"b\"'", "C:\\my dir\\", "x\\\\\"y", "", "çã ü" };
            EqSeq(new[] { "prog" }.Concat(args), ScrcpyArgs.Split("prog " + WinArg.Join(args)));
        });
        Test("ScrcpyArgs.Read: serial and push target", () =>
        {
            var a = ScrcpyArgs.Read(new[] { "scrcpy.exe", "--serial=R5CT11111111", "--window-title=Celular", "--no-audio" });
            Eq("R5CT11111111", a.Serial); Eq("/sdcard/Download/", a.PushTarget);
            var b = ScrcpyArgs.Read(new[] { "scrcpy", "-s", "192.0.2.9:42155", "--push-target=/sdcard/DCIM/PC" });
            Eq("192.0.2.9:42155", b.Serial); Eq("/sdcard/DCIM/PC/", b.PushTarget);
            var c = ScrcpyArgs.Read(new[] { "scrcpy", "-sXM0TEST00001", "--push-target", "/sdcard/Movies/" });
            Eq("XM0TEST00001", c.Serial); Eq("/sdcard/Movies/", c.PushTarget);
            Eq("192.0.2.5:5555", ScrcpyArgs.Read(new[] { "scrcpy", "--tcpip=192.0.2.5" }).Serial);
            Eq("192.0.2.5:5556", ScrcpyArgs.Read(new[] { "scrcpy", "--tcpip=192.0.2.5:5556" }).Serial);
            Eq(null, ScrcpyArgs.Read(new[] { "scrcpy", "--tcpip" }).Serial);
            Eq(null, ScrcpyArgs.Read(new[] { "scrcpy" }).Serial);
            Eq("B", ScrcpyArgs.Read(new[] { "scrcpy", "--serial=A", "--serial", "B" }).Serial);
        });
        Test("AdbArgs.Command: the adb subcommand after the global options", () =>
        {
            Eq("push", AdbArgs.Command(new[] { "adb.exe", "-s", "R5CT11111111", "push", "C:\\a.png", "/sdcard/" }));
            Eq("fork-server", AdbArgs.Command(new[] { "adb", "-L", "tcp:5037", "fork-server", "server", "--reply-fd", "512" }));
            Eq("shell", AdbArgs.Command(new[] { "adb", "-s", "X", "shell", "echo push" }));
            Eq("push", AdbArgs.Command(new[] { "adb", "-d", "push", "a", "b" }));
            Eq(null, AdbArgs.Command(new[] { "adb" }));
        });
        Test("AdbArgs.Devices: ids adb lists as ready", () =>
        {
            EqSeq(new[] { "R5CT11111111", "adb-XM0TEST00001-AbCd12._adb-tls-connect._tcp" }, AdbArgs.Devices(
                "List of devices attached\nR5CT11111111\tdevice\n192.0.2.2:5555\toffline\nadb-XM0TEST00001-AbCd12._adb-tls-connect._tcp\tdevice\r\n\n"));
            EqSeq(new string[0], AdbArgs.Devices("List of devices attached\n\n"));
        });

        // ---- drag.exe's command line, and where its files are
        Test("Layout: the home from BORGES_ANDROID_HOME or the profile; config.json, log and bundled adb in it", () =>
        {
            Eq(@"C:\Users\voce\.borges-android", Layout.DefaultHome(Env("USERPROFILE", @"C:\Users\voce")));
            Eq(@"E:\ba", Layout.DefaultHome(Env("USERPROFILE", @"C:\Users\voce", "BORGES_ANDROID_HOME", @" E:\ba ")));
            Eq(@"E:\ba\config.json", Layout.ConfigFile(@"E:\ba", Env()));
            Eq(@"E:\outro.json", Layout.ConfigFile(@"E:\ba", Env("BORGES_ANDROID_CONFIG", @"E:\outro.json")));
            Eq(@"E:\ba\logs\drag.log", Layout.LogFile(@"E:\ba", false));
            Eq(@"E:\ba\logs\drag-test.log", Layout.LogFile(@"E:\ba", true));
            Eq(@"E:\ba\tools\platform-tools\adb.exe", Layout.BundledAdb(@"E:\ba"));
        });
        Test("Options.Parse: no options is the normal copy, in the default home", () =>
        {
            var o = Options.Parse(new string[0], Env("USERPROFILE", @"C:\Users\voce"));
            Eq(@"C:\Users\voce\.borges-android", o.Home); Eq(null, o.Folder); Eq(null, o.Serial); Eq(null, o.Error);
            Eq(false, o.IsTest);
            Eq(@"Local\BorgesAndroid.Drag", o.MutexName); Eq(@"Local\BorgesAndroid.Drag.Exit", o.ExitEventName);
        });
        Test("Options.Parse: --home beats BORGES_ANDROID_HOME; --serial and --folder make a test copy with its own names", () =>
        {
            var env = Env("USERPROFILE", @"C:\Users\voce", "BORGES_ANDROID_HOME", @"E:\outra");
            Eq(@"E:\outra", Options.Parse(new string[0], env).Home, "env");
            var o = Options.Parse(new[] { "--home", @"E:\ba", "--folder", "/sdcard/DCIM/t/", "--serial", "R5CT11111111" }, env);
            Eq(@"E:\ba", o.Home); Eq("/sdcard/DCIM/t/", o.Folder); Eq("R5CT11111111", o.Serial); Eq(null, o.Error);
            Eq(true, o.IsTest);
            Eq(@"Local\BorgesAndroid.Drag.Test", o.MutexName); Eq(@"Local\BorgesAndroid.Drag.Test.Exit", o.ExitEventName);
            Eq("/sdcard/x/", Options.Parse(new[] { "--pasta", "/sdcard/x/" }, env).Folder, "--pasta");
            Eq(true, Options.Parse(new[] { "--serial", "XM0TEST00001" }, env).IsTest, "--serial alone");
            Eq(false, Options.Parse(new[] { "--home", @"E:\ba" }, env).IsTest, "--home alone");
        });
        Test("Options.Parse: an error comes back with a home to log it in", () =>
        {
            var env = Env("USERPROFILE", @"C:\Users\voce");
            var missing = Options.Parse(new[] { "--home" }, env);
            Eq("--home sem valor", missing.Error); Eq(@"C:\Users\voce\.borges-android", missing.Home);
            Eq("--serial sem valor", Options.Parse(new[] { "--serial", " " }, env).Error);
            var unknown = Options.Parse(new[] { "--outra", "--home", @"E:\ba" }, env);
            Eq("opção desconhecida: --outra", unknown.Error); Eq(@"E:\ba", unknown.Home);
            var bad = Options.Parse(new[] { "--home", @"E:\a|b" }, env);
            Eq(@"pasta inválida: E:\a|b", bad.Error); Eq(Layout.FallbackHome(), bad.Home);
        });

        // ---- which adb: the order server/lib/config.mjs (resolveTool) uses
        Test("AdbFinder: BORGES_ADB, then config.json's adb if that file exists, then the bundled one, then the PATH", () =>
        {
            const string home = @"C:\Users\voce\.borges-android";
            const string sdk = @"C:\sdk\platform-tools\adb.exe";
            const string bundled = home + @"\tools\platform-tools\adb.exe";
            var pc = new FakePc();
            pc.Files[home + @"\config.json"] = "{ \"version\": 1, \"adb\": \" C:\\\\sdk\\\\platform-tools\\\\adb.exe \", \"phones\": [] }";
            pc.Files[sdk] = "";
            pc.Files[bundled] = "";
            pc.Vars["BORGES_ADB"] = @"C:\outro\adb.exe";
            string problem;
            Eq(@"C:\outro\adb.exe", pc.Finder(home).Find(out problem), "BORGES_ADB");
            pc.Vars.Remove("BORGES_ADB");
            Eq(sdk, pc.Finder(home).Find(out problem), "config.json");
            pc.Files.Remove(sdk);
            Eq(bundled, pc.Finder(home).Find(out problem), "config.json names a file that is not there");
            pc.Files.Remove(bundled);
            Eq("adb", pc.Finder(home).Find(out problem), "PATH");
            Eq(null, problem, "problem");
        });
        Test("AdbFinder: BORGES_ANDROID_CONFIG; a broken config.json is reported and skipped", () =>
        {
            var pc = new FakePc();
            pc.Files[@"E:\ba\tools\platform-tools\adb.exe"] = "";
            pc.Files[@"E:\ba\config.json"] = "{ \"adb\": ";
            string problem;
            Eq(@"E:\ba\tools\platform-tools\adb.exe", pc.Finder(@"E:\ba").Find(out problem));
            True(problem != null && problem.StartsWith(@"não deu para ler E:\ba\config.json ("), "problem: " + problem);
            pc.Files[@"E:\outro\config.json"] = "{ \"adb\": \"E:\\\\outro\\\\adb.exe\" }";
            pc.Files[@"E:\outro\adb.exe"] = "";
            pc.Vars["BORGES_ANDROID_CONFIG"] = @"E:\outro\config.json";
            Eq(@"E:\outro\adb.exe", pc.Finder(@"E:\ba").Find(out problem));
            Eq(null, problem, "problem");
        });
        Test("AdbFinder.FromConfig: the top-level adb only, BOM or not", () =>
        {
            Eq(@"C:\a b\adb.exe", AdbFinder.FromConfig("\uFEFF{\"adb\": \"C:\\\\a b\\\\adb.exe\"}"));
            Eq("", AdbFinder.FromConfig("{}"));
            Eq("", AdbFinder.FromConfig(""));
            Eq("", AdbFinder.FromConfig("{\"adb\": \" \", \"scrcpy\": \"x\"}"));
            Eq("", AdbFinder.FromConfig("{\"posting\": {\"adb\": \"x\"}}"));
            Eq("", AdbFinder.FromConfig("{\"adb\": 5}"));
            Eq("", AdbFinder.FromConfig("[1, 2]"));
            Throws<ArgumentException>(() => AdbFinder.FromConfig("{ \"adb\": "), "broken JSON");
        });

        // ---- DropDates: one look at the push folder of a phone
        Test("DropDates: the first look dates what arrived there in the last hour", () =>
        {
            var phone = new FakePhone { Dated = 2 };
            var dates = new DropDates(phone, "/sdcard/Download", "R5CT11111111", () => false, ms => { });
            Eq(2, dates.Look());
            EqSeq(new[] { 96400L }, phone.Fixes);
            EqSeq(new[] { "/sdcard/Download/" }, phone.Dirs);
        });
        Test("DropDates: no fix while the folder stays the same, one when it changes", () =>
        {
            var phone = new FakePhone();
            var dates = new DropDates(phone, "/sdcard/Download/", "R5CT11111111", () => false, ms => { });
            dates.Look();
            Eq(0, dates.Look(), "same stamp");
            phone.Stamp = "s2";
            Eq(1, dates.Look(), "changed");
            Eq(2, phone.Fixes.Count, "fixes");
        });
        Test("DropDates: waits while an adb push runs on the PC, 30 min at most", () =>
        {
            var phone = new FakePhone();
            int pushes = 3, slept = 0;
            new DropDates(phone, "/sdcard/Download/", "R5CT11111111", () => pushes-- > 0, ms => slept += ms).Look();
            Eq(3000, slept, "three pushes");
            Eq(1, phone.Fixes.Count, "fixed after them");
            slept = 0;
            new DropDates(phone, "/sdcard/Download/", "R5CT11111111", () => true, ms => slept += ms).Look();
            Eq(1800000, slept, "a push that never ends");
            Eq(2, phone.Fixes.Count, "fixed anyway");
        });
        Test("DropDates: a look that failed is tried again, folder unchanged", () =>
        {
            var phone = new FakePhone { Fail = new InvalidOperationException("sem conexão") };
            var dates = new DropDates(phone, "/sdcard/Download/", "R5CT11111111", () => false, ms => { });
            bool threw = false;
            try { dates.Look(); } catch (InvalidOperationException) { threw = true; }
            Eq(true, threw, "the failure reaches the caller");
            phone.Fail = null;
            Eq(1, dates.Look(), "second try");
        });

        // ---- the main loop: nothing restarts the program before the next sign-in
        Test("Loop.Every: a step that throws is reported and the loop goes on", () =>
        {
            int calls = 0;
            var errors = new List<string>();
            using (var quit = new ManualResetEvent(false))
            {
                Loop.Every(() =>
                {
                    calls++;
                    if (calls == 3) quit.Set();
                    else throw new InvalidOperationException("falha " + calls);
                }, quit, 1, e => errors.Add(e.Message));
            }
            Eq(3, calls, "steps");
            EqSeq(new[] { "falha 1", "falha 2" }, errors);
        });

        Console.WriteLine();
        Console.WriteLine(pass + " ok, " + fail + " falharam");
        return fail == 0 ? 0 : 1;
    }
}
