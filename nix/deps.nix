{
  lib,
  fetchPnpmDeps,
  pnpm_12,
}:

let
  source = import ./source.nix { inherit lib; };
in
fetchPnpmDeps {
  inherit (source) pname version src;
  pnpm = pnpm_12;
  fetcherVersion = 5;
  hash = "sha256-Cpp5IsqvjLpcclQFXvnWfujlt+F9EWyrze88LC8OfMo=";
}
