using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace BorgesAndroid.Drag {
    // What DropDates does on one phone, through adb.
    public sealed class Phone : IDropPhone {
        public readonly Adb Adb;

        public Phone(Adb adb) {
            Adb = adb;
        }

        public long Now() {
            return long.Parse(Adb.Shell("date +%s").Trim(), CultureInfo.InvariantCulture);
        }

        // Dates now, so they show first, the photos and videos that arrived in these folders with the PC's old date
        // (a plain adb push); returns how many.
        public int FixMisdated(IEnumerable<string> dirs, long since) {
            var items = Content.Parse(Adb.Shell(Content.MisdatedCommand(dirs, since)));
            if (items.Count > 0) Adb.Shell(Content.IndexCommand(items.Select(i => i.Path)));
            return items.Count;
        }

        // Changes whenever a file lands in, or leaves, one of these folders.
        public string DirStamp(IEnumerable<string> dirs) {
            return Adb.Shell("stat -c '%n %y' " + string.Join(" ", dirs.Select(d => Sh.Quote(d))) + " 2>/dev/null; true");
        }
    }
}
