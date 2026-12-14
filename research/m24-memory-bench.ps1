param(
    [string]$Executable = 'target/release/genesis.exe',
    [string]$OutputCsv = 'research/m24-memory.csv'
)

$Executable = (Resolve-Path -LiteralPath $Executable).Path
$OutputCsv = [System.IO.Path]::GetFullPath($OutputCsv)
$tempRoot = Join-Path $env:TEMP ('genesis-m24-memory-' + [guid]::NewGuid().ToString('N'))
$tempRoot = [System.IO.Path]::GetFullPath($tempRoot)
$tempPrefix = [System.IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
if (-not $tempRoot.StartsWith($tempPrefix, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Temporary benchmark directory escaped the system temp directory' }
New-Item -ItemType Directory -Path $tempRoot | Out-Null
$rows = [System.Collections.Generic.List[string]]::new()
$rows.Add('repetition,population,policy,ticks,elapsed_seconds,peak_working_set_bytes,memory_entries_final,final_population')

try {
    foreach ($repetition in 1..3) {
      foreach ($population in @(100, 500, 1000)) {
        foreach ($policy in @('greedy', 'memory')) {
            $csv = Join-Path $tempRoot "$repetition-$population-$policy.csv"
            $options = "ticks=50 population=$population initial_food=10 vision=3 metabolism=1 harvest=3 regeneration=1 policy=$policy cognitive_metrics=1 memory_capacity=512 planning_depth=16 planning_expansions=64"
            $arguments = @('--research', "`"$options`"", "`"$csv`"")
            $watch = [System.Diagnostics.Stopwatch]::StartNew()
            $child = Start-Process -FilePath $Executable -ArgumentList $arguments -PassThru -WindowStyle Hidden
            $peak = [int64]0
            do {
                $live = Get-Process -Id $child.Id -ErrorAction SilentlyContinue
                if ($live) { $peak = [Math]::Max($peak, [int64]$live.WorkingSet64) }
                Start-Sleep -Milliseconds 30
            } while (Get-Process -Id $child.Id -ErrorAction SilentlyContinue)
            $child.WaitForExit()
            $watch.Stop()
            if ($child.ExitCode -ne 0) { throw "$population/$policy run exited with code $($child.ExitCode)" }
            $records = Import-Csv -LiteralPath $csv
            $last = $records[-1]
            $rows.Add("$repetition,$population,$policy,50,$([Math]::Round($watch.Elapsed.TotalSeconds,6)),$peak,$($last.memory_entries),$($last.living_population)")
            Write-Host "rep $repetition $population $policy`: $([Math]::Round($watch.Elapsed.TotalSeconds,3)) s; peak working set $peak bytes"
        }
      }
    }
    Set-Content -LiteralPath $OutputCsv -Value $rows -Encoding utf8
}
finally {
    if ($tempRoot.StartsWith($tempPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force
    }
}
