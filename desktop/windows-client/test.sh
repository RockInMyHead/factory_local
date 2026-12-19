#!/bin/bash
set -eu
cd "$(dirname "$0")"
temp=$(mktemp -d)
mono --interp /usr/lib/mono/4.5/mcs.exe -out:"$temp/ServerTests.exe" -r:System.Net.Http -r:System.Web.Extensions Server.cs ServerTests.cs
unset SCLAD_SERVER_URL
HOME="$temp" XDG_DATA_HOME="$temp" SKLAD_TEMP_PROFILE=1 timeout 25s mono --interp "$temp/ServerTests.exe"
