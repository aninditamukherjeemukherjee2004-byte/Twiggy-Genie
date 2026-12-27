<#
.SYNOPSIS
Runs the existing live Groq evaluation harness against a running Twiggy API.
.DESCRIPTION
Requires uv, the seeded API and the Groq-enabled AI worker. Live calls consume
provider quota. Each mode writes its report to a separate results directory.
#>
param(
  [ValidateSet("Full", "Retest", "Case36")]
  [string]$Mode = "Full",
  [string]$BaseUrl = "http://127.0.0.1:3000",
  [double]$Interval = 6.5
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$arguments = @(
  "run", "--directory", (Join-Path $root "ai"), "python", "-m", "evals.run",
  "--base-url", $BaseUrl, "--live", "--interval", $Interval.ToString([Globalization.CultureInfo]::InvariantCulture)
)

switch ($Mode) {
  "Full" {
    $arguments += @("--limit", "40")
    $folder = "live"
  }
  "Retest" {
    $arguments += @("--ids", "1", "5", "10", "15", "17", "20", "29", "34", "36")
    $folder = "retest"
  }
  "Case36" {
    $arguments += @("--ids", "36")
    $folder = "retry-36"
  }
}

$arguments += @("--out-dir", (Join-Path $root "evals/results/local/$folder"))
& uv @arguments
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
