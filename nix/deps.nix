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
  hash = "sha256-LQWCSB2N0NkojdBmEr91jJmOe1mU3UKkMlbnsTSHL4g=";
}
