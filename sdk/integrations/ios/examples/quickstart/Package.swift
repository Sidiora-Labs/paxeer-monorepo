// swift-tools-version: 5.9
// SPDX-License-Identifier: Apache-2.0
import PackageDescription

let package = Package(
  name: "Quickstart",
  platforms: [.macOS(.v12), .iOS(.v15)],
  dependencies: [
    .package(url: "https://github.com/Sidiora-Labs/LayerXMobile.git", exact: "0.1.0")
  ],
  targets: [
    .executableTarget(name: "Quickstart", dependencies: [
      .product(name: "LayerXMobile", package: "LayerXMobile")
    ])
  ]
)
