using System;
using System.Text;

static class TerraformArgs {
  public static void Main(string[] args) {
    Console.OutputEncoding = new UTF8Encoding(false);
    Console.WriteLine(Environment.GetEnvironmentVariable("TF_DATA_DIR"));
    var hasChdir = args.Length > 0 && args[0].StartsWith("-chdir=", StringComparison.Ordinal);
    Console.WriteLine(hasChdir ? args[0].Substring("-chdir=".Length) : Environment.CurrentDirectory);
    for (var index = hasChdir ? 1 : 0; index < args.Length; index++) Console.WriteLine(args[index]);
  }
}
