$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
if (-not $env:ARY_POLARIS_ODBC -or -not $env:ARY_POLARIS_QUERY) { throw 'No configurado' }
$conn = New-Object System.Data.Odbc.OdbcConnection($env:ARY_POLARIS_ODBC)
try {
  $conn.Open()
  $cmd = $conn.CreateCommand()
  $cmd.CommandText = $env:ARY_POLARIS_QUERY
  $cmd.CommandTimeout = 12
  [void]$cmd.Parameters.Add('folio',[System.Data.Odbc.OdbcType]::NVarChar,100)
  $cmd.Parameters[0].Value = [string]$inputData.folio
  [void]$cmd.Parameters.Add('estacion',[System.Data.Odbc.OdbcType]::NVarChar,100)
  $cmd.Parameters[1].Value = [string]$inputData.station
  $reader = $cmd.ExecuteReader()
  try {
    if (-not $reader.Read()) { [Console]::Write('null'); exit 0 }
    $dateValue = $reader['fecha']
    $date = if ($dateValue -is [datetime]) { $dateValue.ToString('yyyy-MM-dd') } else { [string]$dateValue }
    $row = @{folio=[string]$reader['folio']; estacion=[string]$reader['estacion']; cliente=[string]$reader['cliente']; fecha=$date; importe= $(if ($reader['importe'] -ne [DBNull]::Value) { [decimal]$reader['importe'] } else { $null })}
    if ($reader.Read()) { [Console]::Write('null'); exit 0 }
    [Console]::Write(($row | ConvertTo-Json -Compress))
  } finally { $reader.Dispose() }
} finally { $conn.Dispose() }
