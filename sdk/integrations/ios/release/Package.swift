// swift-tools-version: 5.9
// SPDX-License-Identifier: Apache-2.0
import PackageDescription

let package = Package(
  name: "LayerXMobile",
  platforms: [.iOS(.v15), .macOS(.v12)],
  products: [.library(name: "LayerXMobile", targets: ["LayerXMobile"])],
  dependencies: [
    .package(url: "https://github.com/Sidiora-Labs/LayerXSDK.git", exact: "0.1.0"),
    .package(url: "https://github.com/apple/swift-crypto.git", exact: "3.12.5"),
  ],
  targets: [
    .target(
      name: "LayerXMobile",
      dependencies: [
        .product(name: "LayerXSDK", package: "LayerXSDK"),
        .product(name: "Crypto", package: "swift-crypto"),
      ]
    )
  ]
)
