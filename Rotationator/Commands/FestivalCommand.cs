using System.Buffers.Binary;
using System.Text.Json;
using OatmealDome.BinaryData;
using OatmealDome.NinLib.Byaml;
using OatmealDome.NinLib.Byaml.Dynamic;

namespace Rotationator.Commands;

public static class FestivalCommand
{
    private record Plan(int Id, string[] Teams, int[] Stages, DateTimeOffset Announce,
        DateTimeOffset Start, DateTimeOffset End, DateTimeOffset Result);

    public static void Run(string seed, string planPath, string output)
    {
        var plan = JsonSerializer.Deserialize<Plan>(File.ReadAllText(planPath))
            ?? throw new InvalidDataException("Missing festival plan");
        if (plan.Id <= 0 || plan.Teams is not { Length: 2 } ||
            plan.Teams.Any(t => string.IsNullOrWhiteSpace(t) || t.Length > 12 || t.Any(char.IsControl)) ||
            string.Equals(plan.Teams[0].Trim(), plan.Teams[1].Trim(), StringComparison.OrdinalIgnoreCase) ||
            plan.Stages is not { Length: 3 } || plan.Stages.Distinct().Count() != 3 ||
            plan.Stages.Any(id => id is < 0 or > 15) ||
            !(plan.Announce > DateTimeOffset.MinValue && plan.Announce < plan.Start &&
              plan.Start < plan.End && plan.End < plan.Result))
            throw new InvalidDataException("Invalid festival ID, teams, stages or time order");

        Dictionary<string, dynamic> fest = ByamlFile.Load(seed);
        fest["FestivalId"] = plan.Id;
        foreach (var (name, value) in new[] { ("Announce", plan.Announce), ("Start", plan.Start),
                     ("End", plan.End), ("Result", plan.Result) })
            fest["Time"][name] = value.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:sszzz");

        for (var i = 0; i < 3; i++) fest["Stages"][i]["MapID"] = plan.Stages[i];
        for (var i = 0; i < 2; i++)
        foreach (var field in new[] { "Name", "ShortName" })
        {
            Dictionary<string, dynamic> names = fest["Teams"][i][field];
            foreach (var language in names.Keys.ToArray()) names[language] = plan.Teams[i];
        }

        // Retain the game's news triggers and speaker metadata, replace the old event's script.
        foreach (Dictionary<string, dynamic> news in fest["News"])
        {
            string message = news["NewsType"] switch
            {
                "Announce" => $"{plan.Teams[0]} vs {plan.Teams[1]}!",
                "Start" => "Splatfest has begun!",
                "ResultA" => $"{plan.Teams[0]} wins!",
                "ResultB" => $"{plan.Teams[1]} wins!",
                _ => throw new InvalidDataException("Unsupported news type")
            };
            foreach (var lang in news.Keys.Where(k => k != "NewsType").ToArray())
            {
                var line = news[lang][0];
                line["Text"] = message;
                line["WaitButton"] = true;
                news[lang] = new List<dynamic> { line };
            }
        }
        ByamlFile.Save(output, fest, new ByamlSerializerSettings {
            ByteOrder = ByteOrder.BigEndian, SupportsBinaryData = false, Version = ByamlVersion.One
        });
        FixStringOffsets(output);
        dynamic check = ByamlFile.Load(output);
        if (check["FestivalId"] != plan.Id || check["Teams"][1]["ShortName"]["USen"] != plan.Teams[1])
            throw new InvalidDataException("Festival round trip failed");
    }

    // NinLib 1.1.0 counts characters in the string table offsets. The Wii U
    // indexes UTF-8 bytes. Walk the actual NUL-terminated strings, including
    // the final end offset. Keys in this template are all ASCII.
    private static void FixStringOffsets(string output)
    {
        byte[] file = File.ReadAllBytes(output);
        int start = BinaryPrimitives.ReadInt32BigEndian(file.AsSpan(8));
        if (file[start] != 0xc2) throw new InvalidDataException("Expected a BYAML string table");
        int count = BinaryPrimitives.ReadInt32BigEndian(file.AsSpan(start)) & 0x00ffffff;
        int cursor = start + 4 + 4 * (count + 1);
        for (int i = 0; i <= count; i++)
        {
            BinaryPrimitives.WriteInt32BigEndian(file.AsSpan(start + 4 + 4 * i), cursor - start);
            if (i == count) break;
            int end = Array.IndexOf(file, (byte)0, cursor);
            if (end < 0) throw new InvalidDataException("Unterminated BYAML string");
            cursor = end + 1;
        }
        File.WriteAllBytes(output, file);
    }
}
