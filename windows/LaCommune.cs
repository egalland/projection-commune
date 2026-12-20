// Windows .NET Framework 4.8. No third-party libraries or administrative rights.
using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class LaCommune {
    const string Site = "https://projection-commune.emmanuel-galland117.chatgpt.site";
    const string Prefix = "fr.lacommune.maj_";
    const string Launch = "@echo off\r\ntitle La commune - Mise a jour\r\n\"%~dp0LaCommune.exe\" --update \"%~1\"\r\nexit /b %errorlevel%\r\n";
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Root = Path.Combine(Local, "LaCommune", "MisesAJour");
    static readonly string Home = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    static readonly string[] Browsers = { @"BraveSoftware\Brave-Browser", @"Google\Chrome", @"Microsoft\Edge" };
    static readonly string[] Files = {
        "icons/16.png","icons/32.png","icons/48.png","icons/128.png","README.md",
        "popup.css","popup.html","popup.js","prime.css","prime.js","twitch-vod.js",
        "twitch.css","twitch.js","update-check.js","update.js","worker.js",
        "youtube.css","youtube.js","manifest.json"
    };
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer {MaxJsonLength=65536, RecursionLimit=30};
    static string Str(IDictionary<string,object> data, string key) {
        object item;
        return data != null && data.TryGetValue(key,out item) ? item as string : null;
    }
    static void Check(bool ok, string error) { if (!ok) throw new InvalidDataException(error); }
    static string Error(Exception e) {
        if (e is InvalidDataException) return e.Message;
        if (e is WebException) return "Connexion à La commune impossible. Réessaie plus tard.";
        if (e is IOException || e is UnauthorizedAccessException) return "Dossier inaccessible ou fichier occupé. Ferme les fichiers ouverts et réessaie.";
        return "Mise à jour impossible. Relance Activer.cmd ou utilise le ZIP manuel.";
    }
    static string Digest(byte[] bytes) {
        using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(bytes)).Replace("-", "");
    }
    internal static string ExtensionId(string folder) {
        string path = char.ToUpperInvariant(folder[0]) + folder.Substring(1);
        return new string(Digest(Encoding.Unicode.GetBytes(path)).Take(32)
            .Select(c => (char)('a' + Convert.ToInt32(c.ToString(),16))).ToArray());
    }
    static Version Parse(string value) {
        Version v;
        Check(Regex.IsMatch(value ?? "", @"\A(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}\z", RegexOptions.CultureInvariant)
            && Version.TryParse(value, out v), "Version invalide.");
        v = new Version(value);
        Check(v.Major <= 65535 && v.Minor <= 65535 && v.Build <= 65535 && value == v.ToString(), "Version non reconnue.");
        return v;
    }
    static Dictionary<string,object> Decode(byte[] body) {
        return Json.Deserialize<Dictionary<string,object>>(Utf8.GetString(body).TrimStart('\uFEFF'));
    }
    static string Manifest(byte[] body, bool incoming) {
        var m = Decode(body);
        Check(Str(m,"name") == "La commune" && Convert.ToInt32(m["manifest_version"]) == 3 &&
            !m.ContainsKey("key") && !m.ContainsKey("update_url") &&
            Str(m["background"] as IDictionary<string,object>, "service_worker") == "worker.js" &&
            Json.Serialize(m["host_permissions"]) == "[\"" + Site + "/*\"]", "Ce dossier ne correspond pas à La commune.");
        if (incoming) {
            Check(Json.Serialize(m["permissions"]) == "[\"storage\",\"activeTab\",\"alarms\"]" &&
                Json.Serialize(m["optional_permissions"]) == "[\"nativeMessaging\"]" &&
                !m.ContainsKey("optional_host_permissions") && !m.ContainsKey("externally_connectable"),
                "Les autorisations ont changé. Vérifie le ZIP manuellement.");
        }
        var version = Str(m,"version");
        Parse(version);
        return version;
    }
    static void NoLink(string path) {
        if (Directory.Exists(path) || File.Exists(path))
            Check((File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0, "Choisis un dossier local sans lien symbolique.");
    }
    static string Installed(string path) {
        Check(Path.IsPathRooted(path) && !path.StartsWith(@"\\") && Directory.Exists(path) &&
            path == Path.GetFullPath(path).TrimEnd('\\'), "Dossier déplacé. Relance Activer.cmd.");
        NoLink(path);
        NoLink(Path.Combine(path,"icons"));
        foreach (var name in Files) NoLink(Path.Combine(path,name));
        Check(File.Exists(Path.Combine(path,"worker.js")) && File.Exists(Path.Combine(path,"popup.html")),
            "Choisis le dossier de l’extension La commune déjà chargée.");
        return Manifest(File.ReadAllBytes(Path.Combine(path,"manifest.json")),false);
    }
    static byte[] ReadLimited(Stream input,int limit) {
        using (var mem = new MemoryStream()) {
            var buf = new byte[16384];
            int n;
            while ((n=input.Read(buf,0,buf.Length))>0) {
                Check(n + mem.Length <= limit,"Téléchargement trop volumineux.");
                mem.Write(buf,0,n);
            }
            return mem.ToArray();
        }
    }
    static byte[] Download(string file,int limit) {
        var req = (HttpWebRequest)WebRequest.Create(Site + "/" + file);
        req.AllowAutoRedirect = false;
        req.Timeout = req.ReadWriteTimeout = 15000;
        req.Headers[HttpRequestHeader.CacheControl] = "no-cache";
        req.UserAgent = "LaCommune-Windows/1.0";
        using (var response = (HttpWebResponse)req.GetResponse()) {
            Check(response.StatusCode == HttpStatusCode.OK,"Téléchargement indisponible.");
            using (var s = response.GetResponseStream()) return ReadLimited(s,limit);
        }
    }
    internal static Dictionary<string,byte[]> Validate(byte[] bytes, string expected, string hash) {
        Check(Digest(bytes) == hash, "Le contrôle SHA-256 du ZIP a échoué. Installation annulée.");
        var payload = new Dictionary<string,byte[]>(StringComparer.Ordinal);
        using (var z = new ZipArchive(new MemoryStream(bytes),ZipArchiveMode.Read)) {
            Check(z.Entries.Count == Files.Length,"Le contenu du ZIP a changé. Vérifie le ZIP manuellement.");
            foreach (var f in z.Entries) {
                Check(Files.Contains(f.FullName) && !payload.ContainsKey(f.FullName) && f.Length > 0 &&
                    f.Length <= 1048576, "Entrée du ZIP inattendue ou dupliquée.");
                using (var s=f.Open()) payload.Add(f.FullName, ReadLimited(s,1048576));
            }
        }
        Check(Manifest(payload["manifest.json"],true) == expected, "La version du ZIP ne correspond pas à l’annonce.");
        return payload;
    }
    // Paths come from the fixed list above. Never extract a ZIP entry by its supplied path.
    static void Replace(string path,byte[] content) {
        string temp = path + ".tmp-" + Guid.NewGuid().ToString("N");
        try {
            File.WriteAllBytes(temp,content);
            if (File.Exists(path)) File.Replace(temp,path,null);
            else File.Move(temp,path);
        } finally { if (File.Exists(temp)) File.Delete(temp); }
    }
    internal static void Apply(string path, string backup, Dictionary<string,byte[]> data, string version) {
        string old = Installed(path);
        Check(Parse(version) > Parse(old), "La version installée est déjà à jour ou plus récente.");
        Directory.CreateDirectory(Path.Combine(backup, "icons"));
        Directory.CreateDirectory(Path.Combine(path, "icons"));
        foreach (string name in Files) {
            string target = Path.Combine(path,name);
            if (File.Exists(target)) File.Copy(target, Path.Combine(backup,name), false);
        }
        var applied = new Stack<string>();
        try {
            // The manifest is written last. Browser storage lives outside this folder.
            foreach (string name in Files) {
                Replace(Path.Combine(path,name),data[name]);
                applied.Push(name);
            }
            Check(Installed(path) == version, "Échec de vérification des fichiers.");
        } catch {
            bool restored = true;
            foreach (string name in applied) {
                string saved = Path.Combine(backup,name), target = Path.Combine(path,name);
                try {
                    if (File.Exists(saved)) Replace(target, File.ReadAllBytes(saved));
                    else File.Delete(target);
                } catch { restored = false; }
            }
            Check(restored,"Restauration incomplète. Consulte les sauvegardes de La commune dans LocalAppData.");
            throw;
        }
    }
    static string Update(string folder, string expected) {
        var home = Path.Combine(Root,ExtensionId(folder));
        NoLink(Root); NoLink(home);
        Directory.CreateDirectory(home);
        using (File.Open(Path.Combine(home,"verrou"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) {
            string current = Installed(folder);
            Console.WriteLine("La commune " + current + "    " + folder);
            if (expected != null && Parse(current) >= Parse(expected)) return current;
            Console.WriteLine("Recherche de la version publiée…");
            var release = Decode(Download("extension-release.json?t=" + DateTime.UtcNow.Ticks, 4096));
            string version = Str(release,"version");
            Check(expected == null || version == expected, "Une autre version vient de paraître. Relance la vérification.");
            if (Parse(version) <= Parse(current)) return current;
            Console.WriteLine("Téléchargement et vérification de la version " + version + "…");
            var bytes = Download("extension-projection-commune.zip?v=" + version, 2097152);
            var data = Validate(bytes,version,Str(release,"sha256"));
            string backup = Path.Combine(home,"Sauvegardes",current+"-"+DateTime.UtcNow.ToString("yyyyMMdd-HHmmssfff"));
            Apply(folder,backup,data,version);
            Console.WriteLine("Version " + version + " installée. Les réglages du navigateur sont conservés.");
            return version;
        }
    }
    static string Key(string browser, string id) {
        return @"Software\"+ browser + @"\NativeMessagingHosts\" + Prefix + id;
    }
    static string Folder() {
        string path = File.ReadAllText(Path.Combine(Home,"dossier.txt"),Utf8);
        Check(String.Equals(Path.Combine(Root,ExtensionId(path)),Home,StringComparison.OrdinalIgnoreCase),
            "Dossier inconnu. Relance Activer.cmd.");
        return path;
    }
    static void Register(string folder, string[] browsers) {
        string id = ExtensionId(folder), home = Path.Combine(Root,id);
        NoLink(Root); NoLink(home);
        Directory.CreateDirectory(home);
        string exe = Path.Combine(home,"LaCommune.exe"), config = Path.Combine(home,"hote.json");
        var info = new {
            name = Prefix+id, description = "Mise à jour de La commune", path = exe, type = "stdio",
            allowed_origins = new[] { "chrome-extension://" + id + "/" }
        };
        Replace(exe,File.ReadAllBytes(typeof(LaCommune).Assembly.Location));
        Replace(config,Utf8.GetBytes(Json.Serialize(info)));
        Replace(Path.Combine(home,"dossier.txt"),Utf8.GetBytes(folder));
        Replace(Path.Combine(home,"Mettre-a-jour.cmd"),Encoding.ASCII.GetBytes(Launch));
        foreach (var browser in browsers) {
            using (var k = Registry.CurrentUser.CreateSubKey(Key(browser,id))) k.SetValue("",config,RegistryValueKind.String);
        }
    }
    static void Unregister(string id) {
        Check(Regex.IsMatch(id,@"\A[a-p]{32}\z"),"Identifiant inconnu.");
        string home = Path.Combine(Root,id);
        NoLink(Root); NoLink(home);
        foreach (var browser in Browsers) {
            string key = Key(browser,id);
            string config = Registry.GetValue(@"HKEY_CURRENT_USER\" + key,"",null) as string;
            if (config == Path.Combine(home,"hote.json")) Registry.CurrentUser.DeleteSubKey(key,false);
        }
        foreach (string f in new[] {"hote.json","Mettre-a-jour.cmd","dossier.txt","LaCommune.exe","verrou"}) {
            string file = Path.Combine(home,f);
            if (File.Exists(file)) File.Delete(file);
        }
        Console.WriteLine("Assistant désactivé. L’extension, ses réglages et ses sauvegardes sont conservés.");
    }
    static void Find(Dictionary<string,List<string>> found,string browser) {
        // Only during setup. Read local unpacked extension paths, never write browser preferences.
        string root = Path.Combine(Local,browser,"User Data");
        if (!Directory.Exists(root)) return;
        var parser = new JavaScriptSerializer {MaxJsonLength=32*1024*1024, RecursionLimit=160};
        foreach (string profile in Directory.GetDirectories(root)) {
            if (!Regex.IsMatch(Path.GetFileName(profile),@"^(Default|Profile \d+)$")) continue;
            foreach (var file in new[] {"Secure Preferences","Preferences"}) {
                string pref=Path.Combine(profile,file);
                if (!File.Exists(pref)) continue;
                try {
                    string json;
                    using (var stream = new FileStream(pref,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
                    using (var reader = new StreamReader(stream)) {
                        if (stream.Length>parser.MaxJsonLength) continue;
                        json=reader.ReadToEnd();
                    }
                    var prefs=parser.Deserialize<Dictionary<string,object>>(json);
                    var extensions=(Dictionary<string,object>)prefs["extensions"];
                    var settings=(Dictionary<string,object>)extensions["settings"];
                    foreach (var pair in settings) {
                        var entry=pair.Value as IDictionary<string,object>;
                        string path=Str(entry,"path");
                        if (path==null || !Regex.IsMatch(path,@"^[A-Za-z]:\\") || ExtensionId(path)!=pair.Key) continue;
                        try {
                            Installed(path);
                            if (!found.ContainsKey(path)) found[path]=new List<string>();
                            if (!found[path].Contains(browser)) found[path].Add(browser);
                        } catch { /* Other unpacked extensions. */ }
                    }
                } catch { /* Locked or unsupported preferences: use the folder chooser. */ }
            }
        }
    }
    static string Choose(List<string> paths, bool browse) {
        for (int i=0;i<paths.Count;i++) Console.WriteLine("  " + (i+1) + ". " + paths[i]);
        if (browse) Console.WriteLine("  0. Choisir un autre dossier");
        if (paths.Count > 0) {
            Console.Write("Numéro du dossier (Entrée pour le premier, Q pour annuler) > ");
            var value=Console.ReadLine();
            if (value=="") return paths[0];
            int i;
            if (!Int32.TryParse(value,out i) || i<0 || i>paths.Count) return null;
            if (i>0) return paths[i-1];
        }
        if (!browse) return null;
        using (var picker = new FolderBrowserDialog()) {
            picker.Description="Sélectionne le dossier La commune chargé dans les extensions du navigateur, celui qui contient manifest.json.";
            picker.ShowNewFolderButton=false;
            return picker.ShowDialog()==DialogResult.OK ? picker.SelectedPath : null;
        }
    }
    static void Setup(string[] args) {
        if (args[0]=="--uninstall") {
            if (!Directory.Exists(Root)) return;
            var ids = Directory.GetDirectories(Root).Where(dir=>Regex.IsMatch(Path.GetFileName(dir),@"^[a-p]{32}$")
                && File.Exists(Path.Combine(dir,"dossier.txt"))).ToList();
            var folders = ids.Select(dir=>File.ReadAllText(Path.Combine(dir,"dossier.txt"))).ToList();
            if (folders.Count==0) { Console.WriteLine("Aucun assistant installé."); return; }
            string selected = args.Length==2 ? args[1] : Choose(folders,false);
            if (selected!=null && folders.Contains(selected)) Unregister(Path.GetFileName(ids[folders.IndexOf(selected)]));
            return;
        }
        var found = new Dictionary<string,List<string>>(StringComparer.OrdinalIgnoreCase);
        string path;
        if (args.Length==3) {
            path = Path.GetFullPath(args[1]).TrimEnd('\\');
            Check(Browsers.Contains(args[2]),"Navigateur inconnu.");
            found[path]=new List<string> { args[2] };
        } else {
            Console.WriteLine("La commune · Activer le bouton de mise à jour");
            Console.WriteLine("Recherche locale du dossier chargé dans Brave, Edge ou Chrome…");
            foreach (string browser in Browsers) Find(found,browser);
            path=Choose(found.Keys.ToList(),true);
            if (path==null) return;
        }
        string version=Installed(path);
        string[] targets = found.ContainsKey(path) ? found[path].ToArray() : Browsers;
        if (args.Length!=3) {
            Console.WriteLine("Extension " + version + " · " + path);
            Console.WriteLine("L’assistant sera enregistré pour ce dossier et ce compte Windows.");
            Console.Write("Installer la dernière version en conservant les réglages ? [O/N] ");
            if (!String.Equals(Console.ReadLine(),"O",StringComparison.OrdinalIgnoreCase)) return;
        }
        string installed=Update(path,null);
        Register(path,targets);
        Console.WriteLine("La commune " + installed + " est prête. Recharge l’extension une fois dans ton navigateur.");
        Console.WriteLine("Garde le dossier chargé. Pour la suite, clique sur le ! dans La commune.");
    }
    static object Native(string origin) {
        string path=Folder();
        Check(origin=="chrome-extension://"+ExtensionId(path)+"/","Extension non reconnue.");
        var input=new BinaryReader(Console.OpenStandardInput());
        int count=input.ReadInt32();
        Check(count>0 && count<=1024,"Message invalide.");
        byte[] raw=input.ReadBytes(count);
        Check(raw.Length==count,"Message tronqué.");
        var msg=Decode(raw);
        string action=Str(msg,"action"), expected=Str(msg,"version");
        if (action=="status" && msg.Count==1) return new {ok=true,version=Installed(path)};
        Check(action=="update" && msg.Count==2 && expected!=null,"Commande inconnue.");
        var target = Parse(expected);
        if (Parse(Installed(path))<target) {
            Check(File.ReadAllText(Path.Combine(Home,"Mettre-a-jour.cmd"),Encoding.ASCII)==Launch,"Relance Activer.cmd.");
            var info = new ProcessStartInfo {
                FileName=Path.Combine(Environment.SystemDirectory,"cmd.exe"),
                Arguments="/d /c Mettre-a-jour.cmd "+target.ToString(),
                WorkingDirectory=Home, UseShellExecute=true, WindowStyle=ProcessWindowStyle.Normal
            };
            using (var cmd=Process.Start(info)) {
                cmd.WaitForExit();
                Check(cmd.ExitCode==0,"Échec de la mise à jour. Réessaie ou utilise le ZIP manuel.");
            }
        }
        string version=Installed(path);
        Check(version==expected,"Une autre version est installée. Recharge l’extension.");
        return new {ok=true,version=version};
    }
    [STAThread]
    public static int Main(string[] args) {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        if (args.Length>0 && args[0].StartsWith("chrome-extension://",StringComparison.Ordinal)) {
            object reply;
            try { reply=Native(args[0]); } catch(Exception e) { reply=new {ok=false,error=Error(e)}; }
            byte[] data=Utf8.GetBytes(Json.Serialize(reply));
            using (var writer=new BinaryWriter(Console.OpenStandardOutput())) {
                writer.Write(data.Length); writer.Write(data);
            }
            return 0;
        }
        try {
            if (args.Length==2 && args[0]=="--update") {
                Parse(args[1]); Update(Folder(),args[1]);
                Console.WriteLine("Terminé. Actualise les onglets du salon et de la vidéo.");
                System.Threading.Thread.Sleep(1200);
            } else if (args.Length>=1 && (args[0]=="--install" || args[0]=="--uninstall")) {
                Setup(args);
            } else return 1;
            return 0;
        } catch(Exception e) {
            Console.Error.WriteLine(Error(e));
            if (args.Length>0 && args[0]=="--update") System.Threading.Thread.Sleep(3500);
            return 1;
        }
    }
}
