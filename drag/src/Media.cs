using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;

namespace BorgesAndroid.Drag {
    // One photo or video in the phone's MediaStore.
    public sealed class MediaItem {
        public long Id;
        public bool IsVideo;
        public long Size;
        public long Added;
        public long Modified;
        public long DurationMs;
        public string Path = "";

        public string Name {
            get { return Path.Substring(Path.LastIndexOf('/') + 1); }
        }
    }

    // MediaStore through Android's `content` shell command.
    public static class Content {
        // In the order the rows print them; _data goes last because a path may hold ", ".
        static readonly string[] Columns = { "_id", "media_type", "_size", "date_added", "date_modified", "duration", "_data" };
        public static readonly string Projection = string.Join(":", Columns);
        const string MediaOnly = "media_type IN (1,3)";
        const string Query = "content query --uri content://media/external/file --projection ";
        const string Scan = "am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ";

        public static List<MediaItem> Parse(string output) {
            var items = new List<MediaItem>();
            foreach (var line in (output ?? "").Split('\n')) {
                var item = ParseRow(line.TrimEnd('\r'));
                if (item != null) items.Add(item);
            }
            return items;
        }

        // "Row: 0 _id=12, media_type=1, ..., _data=/storage/...", or null when the line is not a whole row.
        static MediaItem ParseRow(string line) {
            if (!line.StartsWith("Row: ", StringComparison.Ordinal)) return null;
            int pos = line.IndexOf(' ', 5) + 1;
            if (pos == 0) return null;
            var values = new string[Columns.Length];
            for (int i = 0; i < Columns.Length; i++) {
                string key = Columns[i] + "=";
                if (string.CompareOrdinal(line, pos, key, 0, key.Length) != 0) return null;
                pos += key.Length;
                int end = i + 1 < Columns.Length ? line.IndexOf(", " + Columns[i + 1] + "=", pos, StringComparison.Ordinal) : line.Length;
                if (end < 0) return null;
                values[i] = line.Substring(pos, end - pos);
                pos = end + 2;
            }
            long id;
            if (!long.TryParse(values[0], NumberStyles.None, CultureInfo.InvariantCulture, out id)) return null;
            return new MediaItem {
                Id = id, IsVideo = values[1] == "3", Size = Number(values[2]), Added = Number(values[3]),
                Modified = Number(values[4]), DurationMs = Number(values[5]), Path = values[6],
            };
        }

        static long Number(string value) {
            long n;
            return long.TryParse(value, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out n) ? n : 0;
        }

        // Media that arrived since a time with the PC's old file date, as a plain `adb push` leaves it, so it sorts far
        // down the gallery: Samsung keeps such a row without a date, Xiaomi scans it with the old date.
        public static string MisdatedSql(IEnumerable<string> dirs, long since) {
            return MediaOnly + " AND date_added >= " + since.ToString(CultureInfo.InvariantCulture) +
                " AND (date_modified IS NULL OR date_modified < date_added - 60) AND (" +
                string.Join(" OR ", dirs.Select(d => "_data LIKE " + Sql.LikePrefix(Paths.Dir(Paths.ToStorage(d))))) + ")";
        }

        public static string MisdatedCommand(IEnumerable<string> dirs, long since) {
            return Query + Projection + " --where " + Sh.Quote(MisdatedSql(dirs, since));
        }

        // Dates the files now, so they sort first, and has the media scanner index them.
        public static string IndexCommand(IEnumerable<string> paths) {
            var list = paths.ToList();
            var sb = new StringBuilder("touch -c");
            foreach (var p in list) sb.Append(' ').Append(Sh.Quote(p));
            foreach (var p in list) sb.Append("; ").Append(Scan).Append(Sh.Quote(Paths.FileUri(p))).Append(" > /dev/null");
            return sb.ToString();
        }
    }

    public static class Sql {
        public static string Text(string s) {
            return "'" + s.Replace("'", "''") + "'";
        }

        // LIKE for everything under a folder, with the folder's own % and _ taken literally.
        public static string LikePrefix(string dir) {
            return Text(dir.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%") + " ESCAPE '\\'";
        }
    }

    public static class Sh {
        public static string Quote(string s) {
            return "'" + s.Replace("'", "'\\''") + "'";
        }
    }

    public static class Paths {
        public const string Storage = "/storage/emulated/0/";
        static readonly string[] Aliases = { "/sdcard/", "/storage/self/primary/" };

        // MediaStore's own spelling of a shared-storage path.
        public static string ToStorage(string path) {
            foreach (var alias in Aliases)
                if (path.StartsWith(alias, StringComparison.Ordinal)) return Storage + path.Substring(alias.Length);
            return path;
        }

        public static string Dir(string path) {
            return path.EndsWith("/", StringComparison.Ordinal) ? path : path + "/";
        }

        // file:// URI for the media scanner: every byte outside RFC 3986's unreserved set is escaped.
        public static string FileUri(string path) {
            var sb = new StringBuilder("file://");
            foreach (byte b in Encoding.UTF8.GetBytes(path)) {
                char c = (char)b;
                if (b < 0x80 && (char.IsLetterOrDigit(c) || "-._~/".IndexOf(c) >= 0)) sb.Append(c);
                else sb.Append('%').Append(b.ToString("X2", CultureInfo.InvariantCulture));
            }
            return sb.ToString();
        }
    }
}
