#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
set -eu
destination=${1:?Specify a new directory for the standalone Swift package}
mkdir -- "$destination"
destination=$(cd "$destination" && pwd)
cd "$(dirname "$0")/.."
mkdir -p "$destination/Sources/LayerXMobile" "$destination/examples/quickstart/Sources/Quickstart"
cp release/Package.swift LICENSE NOTICE README.md CHANGELOG.md "$destination/"
cp Sources/LayerXMobile/*.swift "$destination/Sources/LayerXMobile/"
cp examples/quickstart/Package.swift "$destination/examples/quickstart/"
cp examples/quickstart/Sources/Quickstart/main.swift "$destination/examples/quickstart/Sources/Quickstart/"
