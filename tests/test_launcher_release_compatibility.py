"""Run isolated PowerShell AST functions; never access a real port or process."""
from pathlib import Path
import shutil
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[1]
POWERSHELL = shutil.which('powershell.exe') or shutil.which('pwsh')


@unittest.skipUnless(POWERSHELL, 'PowerShell unavailable on this platform')
class PowerShellReleaseTests(unittest.TestCase):
    def test_strict_health_and_safe_start_from_actual_launcher_ast(self):
        # Only actual functions are evaluated, never launcher top-level code.
        script = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile('LAUNCHER_PATH', [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ('AST parse failed: ' + ($errors | Out-String)) }
$names = @('ParseHealth','ServiceHealth','CompatibleHealth','Healthy','ServiceHealthy','AssertStartCompatible')
foreach ($name in $names) {
    $node = $ast.FindAll({param($entry) $entry -is [System.Management.Automation.Language.FunctionDefinitionAst]}, $true) | Where-Object Name -CEQ $name
    if (@($node).Count -ne 1) { throw ('Missing function: '+$name) }
    Invoke-Expression $node.Extent.Text
}
$ExpectedRelease = Get-Content -LiteralPath 'RELEASE_PATH' -Raw -Encoding UTF8 | ConvertFrom-Json
$good = @{ok=$true;service='codex-batch-authorizer';version=$ExpectedRelease.version;capabilities=@($ExpectedRelease.required_capabilities)}
if (-not (CompatibleHealth $good)) { throw 'current rejected' }
$invalid = @(
    @{ok=$true;service='codex-batch-authorizer';version='2.0-old-parser';capabilities=@($ExpectedRelease.required_capabilities);running=$true;web_queue=@{running=$true}},
    @{ok=1;service='codex-batch-authorizer';version=$ExpectedRelease.version;capabilities=@($ExpectedRelease.required_capabilities)},
    @{ok=$true;service='other';version=$ExpectedRelease.version;capabilities=@($ExpectedRelease.required_capabilities)},
    @{ok=$true;service='codex-batch-authorizer';version=$ExpectedRelease.version;capabilities=@()},
    @{ok=$true;service='codex-batch-authorizer';version=$ExpectedRelease.version;capabilities=$ExpectedRelease.required_capabilities[0]},
    @{ok=$true;service='codex-batch-authorizer';version=$ExpectedRelease.version;capabilities=@($ExpectedRelease.required_capabilities)+@(1)},
    $null
)
foreach ($bad in $invalid) { if (CompatibleHealth $bad) { throw 'invalid health accepted' } }
if ($null -ne (ParseHealth '{malformed-json')) { throw 'malformed JSON accepted' }
$goodJson = $good | ConvertTo-Json -Compress
foreach ($badRoot in @('[]','true','1','null',('['+$goodJson+']'))) {
    if ($null -ne (ParseHealth $badRoot 200)) { throw 'non-object health JSON accepted' }
}
foreach ($status in @(201,302,400,500)) { if ($null -ne (ParseHealth $goodJson $status)) { throw 'bad status accepted' } }
if (-not (CompatibleHealth (ParseHealth $goodJson 200))) { throw 'valid parsed health rejected' }
$script:MockHealth=$invalid[0]
function ReadHealth { return $script:MockHealth }
if (-not (ServiceHealthy)) { throw 'Owned old service must remain recognized for explicit clean Stop' }
if (Healthy) { throw 'Old service compatibility false positive' }
$listener = [pscustomobject]@{OwningProcess=12345}
try { AssertStartCompatible $listener $true; throw 'unsafe old service accepted' }
catch { if ($_.Exception.Message -notlike '*请先退出旧版，再启动本新版*') { throw } }
try { AssertStartCompatible $listener $false; throw 'foreign service accepted' }
catch { if ($_.Exception.Message -notlike '*请先退出旧版，再启动本新版*') { throw } }
$script:MockHealth=$good
AssertStartCompatible $listener $true
AssertStartCompatible $null $false
# Execute the actual complete Start tail with all process/file operations
# replaced by fail-fast mocks. No gate can be skipped by later top-level code.
$gate = $ast.EndBlock.Statements | Where-Object { $_.Extent.Text -eq 'AssertStartCompatible $listener $owned' }
if (@($gate).Count -ne 1) { throw 'unique actual Start gate missing' }
$tail = $ast.Extent.Text.Substring($gate.Extent.StartOffset)
$script:ProcessCalls=0
function Start-Process { $script:ProcessCalls++; throw 'unexpected process or browser launch' }
function Stop-Process { $script:ProcessCalls++; throw 'unexpected process stop' }
function New-Item { throw 'unexpected file mutation' }
$owned=$true; $NoBrowser=$true; $Url='mock-loopback-no-network'
$script:MockHealth=$invalid[0]
try { & ([scriptblock]::Create($tail)); throw 'unsafe full Start accepted old active service' }
catch { if ($_.Exception.Message -notlike '*请先退出旧版，再启动本新版*') { throw } }
if ($script:ProcessCalls -ne 0) { throw 'old active service was mutated' }
$owned=$false
try { & ([scriptblock]::Create($tail)); throw 'unsafe full Start accepted foreign service' }
catch { if ($_.Exception.Message -notlike '*请先退出旧版，再启动本新版*') { throw } }
if ($script:ProcessCalls -ne 0) { throw 'foreign service was mutated' }
$owned=$true; $script:MockHealth=$good
& ([scriptblock]::Create($tail))
if ($script:ProcessCalls -ne 0) { throw 'compatible owned service unnecessarily restarted' }
$text = [IO.File]::ReadAllText('LAUNCHER_PATH')
if ($text.Contains('existing healthy loopback service')) { throw 'unsafe bypass remains' }
if (-not $text.Contains('AssertStartCompatible $listener $owned')) { throw 'start compatibility gate missing' }
if (-not $text.Contains('if ($owned -and (ServiceHealthy))')) { throw 'old-version clean stop gate missing' }
'PASS actual PowerShell AST, strict health, safe Start, no process or network accessed'
""".replace('LAUNCHER_PATH', str(ROOT / 'launcher.ps1').replace("'", "''")).replace('RELEASE_PATH', str(ROOT / 'service_release.json').replace("'", "''"))
        # Pass one complete command instead of stdin (PowerShell's stdin mode
        # may silently wait for interactive block terminators). No policy edit.
        result = subprocess.run([POWERSHELL, '-NoProfile', '-NonInteractive', '-Command', '& {\n' + script + '\n}'],
                                text=True, encoding='utf-8', errors='replace',
                                capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + '\n' + result.stderr)
        self.assertIn('PASS actual PowerShell AST', result.stdout)
        self.assertNotIn('Exception', result.stderr)


if __name__ == '__main__':
    unittest.main()
