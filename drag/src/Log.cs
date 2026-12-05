using System;
using System.Globalization;
using System.IO;

namespace BorgesAndroid.Drag {
    // <home>\logs\drag.log, kept under 1 MB (the previous one goes to .1). Nothing is written before Open, so the unit
    // tests leave no log behind.
    static class Log {
        static readonly object Gate = new object();
        static string filePath;

        public static void Open(string path) {
            lock (Gate) filePath = path;
        }

        public static void Info(string message) {
            Write("info", message);
        }

        public static void Error(string message) {
            Write("erro", message);
        }

        static void Write(string level, string message) {
            lock (Gate) {
                if (filePath == null) return;
                try {
                    Directory.CreateDirectory(Path.GetDirectoryName(filePath));
                    var file = new FileInfo(filePath);
                    if (file.Exists && file.Length > 1000000) {
                        File.Copy(filePath, filePath + ".1", true);
                        File.Delete(filePath);
                    }
                    string time = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);
                    File.AppendAllText(filePath, time + " " + level + " " + message + Environment.NewLine);
                } catch (IOException) {
                } catch (UnauthorizedAccessException) {
                }
            }
        }
    }
}
