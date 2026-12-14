using System.Globalization;
using OatmealDome.BinaryData;
using OatmealDome.NinLib.Byaml;
using OatmealDome.NinLib.Byaml.Dynamic;

namespace Rotationator.Commands;

// Local parser fixture. Keep it independent of the upload command and modern unlock tables.
public static class LegacyCommand
{
    public static void Run(string output, DateTimeOffset start, int count)
    {
        if (count is < 1 or > 32)
            throw new ArgumentOutOfRangeException(nameof(count), "Expected 1 to 32 phases");
        var phases = new List<dynamic>();
        for (int i = 0; i < count; i++)
        {
            // Use only the first five maps and the original ranked mode.
            var phase = new GambitVersusPhase {
                Length = 4,
                RegularInfo = new() { Rule = VersusRule.Paint, Stages = [i % 5, (i + 1) % 5] },
                GachiInfo = new() { Rule = VersusRule.Area, Stages = [(i + 2) % 5, (i + 3) % 5] }
            };
            phases.Add(phase.ToByamlPhase());
        }
        var date = start.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
        var maps = new List<dynamic>();
        for (int i = 0; i < 5; i++)
            maps.Add(new Dictionary<string, dynamic> { ["Date"] = "2015-04-17", ["MapID"] = i });
        var root = new Dictionary<string, dynamic> {
            ["ByamlInfo"] = new Dictionary<string, dynamic> {
                ["Generator"] = "Offline legacy fixture", ["GenerationTime"] = DateTime.UtcNow.ToString("O"),
                ["BaseByamlStartTime"] = date, ["PhaseLength"] = 4,
                ["ScheduleLength"] = count * 4 / 24f, ["RandomSeed"] = "none"
            },
            ["Version"] = 0, ["DateTime"] = date, ["Phases"] = phases,
            ["WebPost"] = false, ["WaitMatchingTime"] = 25, ["AddMatchingTime"] = 0,
            ["AddFirstMatchingTime"] = 30, ["TimeoutAfterJoin"] = 120,
            ["MapFirstAppear"] = maps, ["WeaponUnlock"] = new List<dynamic>(),
            ["RuleFirstAppear"] = new List<dynamic> {
                new Dictionary<string, dynamic> { ["Date"] = "2015-06-02", ["GachiRule"] = "cVar" }
            }
        };
        var temp = output + "." + Guid.NewGuid().ToString("N");
        try
        {
            ByamlFile.Save(temp, root, new ByamlSerializerSettings {
                ByteOrder = ByteOrder.BigEndian, SupportsBinaryData = false, Version = ByamlVersion.One
            });
            dynamic check = ByamlFile.Load(temp);
            if (check["Version"] != 0 || check["WebPost"] || check["DateTime"] != date ||
                check["Phases"].Count != count)
                throw new InvalidDataException("Legacy header round trip failed");
            foreach (var item in check["Phases"])
            {
                var phase = new GambitVersusPhase(item);
                var ids = phase.RegularInfo.Stages.Concat(phase.GachiInfo.Stages).ToArray();
                if (phase.Length != 4 || phase.RegularInfo.Rule != VersusRule.Paint ||
                    phase.GachiInfo.Rule != VersusRule.Area || ids.Distinct().Count() != 4 ||
                    ids.Any(id => id is < 0 or > 4))
                    throw new InvalidDataException("Legacy phase round trip failed");
            }
            File.Move(temp, output);
        }
        finally { File.Delete(temp); }
    }
}
