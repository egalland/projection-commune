// From a .NET Framework command prompt in the repository:
// csc /codepage:65001 /out:work\test.exe /main:WindowsUpdate /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.IO.Compression.dll windows\LaCommune.cs tests\WindowsUpdate.cs
// work\test.exe
using System;
using System.IO;
using System.Text;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Web.Script.Serialization;
using System.Collections.Generic;

class WindowsUpdate {
    static void Assert(bool ok,string description) { if (!ok) throw new Exception(description); }
    static void Reject(Action operation, string description) {
        try { operation(); } catch(InvalidDataException) { return; }
        throw new Exception(description);
    }
    static string Hash(byte[] bytes) {
        using (var h=SHA256.Create()) return BitConverter.ToString(h.ComputeHash(bytes)).Replace("-","");
    }
    static byte[] Alter(byte[] archive, string mode) {
        using(var stream=new MemoryStream()) {
            stream.Write(archive,0,archive.Length);
            using(var zip=new ZipArchive(stream,ZipArchiveMode.Update,true)) {
                if(mode=="permissions") {
                    var manifest=zip.GetEntry("manifest.json");
                    string content;
                    using(var r=new StreamReader(manifest.Open())) content=r.ReadToEnd();
                    manifest.Delete();
                    using(var w=new StreamWriter(zip.CreateEntry("manifest.json").Open()))
                        w.Write(content.Replace("\"activeTab\"","\"history\""));
                } else {
                    zip.GetEntry("popup.js").Delete();
                    if(mode!="missing") using(var w=new StreamWriter(zip.CreateEntry(mode).Open())) w.Write("test");
                }
            }
            return stream.ToArray();
        }
    }
    static void Main() {
        var release=new JavaScriptSerializer().Deserialize<Dictionary<string,string>>(File.ReadAllText("public/extension-release.json"));
        var version=release["version"];
        var zip=File.ReadAllBytes("public/extension-projection-commune.zip");
        var data=LaCommune.Validate(zip,version,release["sha256"]);
        Reject(()=>LaCommune.Validate(zip,version,"bad digest"),"digest");
        Reject(()=>LaCommune.Validate(zip,"9.9.9",Hash(zip)),"version");
        foreach(string mode in new[]{"permissions","missing","../other.js","popup.html","inconnu.exe"}) {
            byte[] altered=Alter(zip,mode);
            Reject(()=>LaCommune.Validate(altered,version,Hash(altered)),mode);
        }
        var dir=Path.Combine(Path.GetFullPath("work"),"test-"+Guid.NewGuid().ToString("N"));
        var folder=Path.Combine(dir,"Dossier de test (2) é");
        Directory.CreateDirectory(Path.Combine(folder,"icons"));
        foreach(var entry in data) File.WriteAllBytes(Path.Combine(folder,entry.Key),entry.Value);
        var manifestFile=Path.Combine(folder,"manifest.json");
        var old=File.ReadAllText(manifestFile).Replace(version,"1.7.1");
        File.WriteAllText(manifestFile,old);
        var personal=Path.Combine(folder,"personnel.txt");
        var popup=Path.Combine(folder,"popup.js");
        File.WriteAllText(personal,"garder");
        File.WriteAllText(popup,"ancien");
        var id=LaCommune.ExtensionId(folder);
        var broken=new Dictionary<string,byte[]>(data);
        broken.Remove("worker.js");
        bool caught=false;
        try { LaCommune.Apply(folder,Path.Combine(dir,"backup1"),broken,version); }
        catch(KeyNotFoundException) { caught=true; }
        Assert(caught && File.ReadAllText(popup)=="ancien" && File.ReadAllText(manifestFile)==old,"restauration");
        LaCommune.Apply(folder,Path.Combine(dir,"backup2"),data,version);
        Assert(File.ReadAllText(Path.Combine(dir,"backup2","popup.js"))=="ancien","backup");
        Assert(File.ReadAllText(personal)=="garder" && id==LaCommune.ExtensionId(folder),"preservation");
        foreach(var entry in data) Assert(Hash(File.ReadAllBytes(Path.Combine(folder,entry.Key)))==Hash(entry.Value),entry.Key);
        Reject(()=>LaCommune.Apply(folder,Path.Combine(dir,"backup3"),data,version),"same");
        Reject(()=>LaCommune.Apply(folder,Path.Combine(dir,"backup4"),data,"1.7.1"),"downgrade");
        Console.WriteLine("OK Windows: SHA-256, version, permissions, ZIP, dossier, sauvegarde et restauration.");
    }
}
