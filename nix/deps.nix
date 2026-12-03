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
  hash = "sha256-b5DR6JM5lO4l3egDbvvUXRq7NhdedjY+aUPkYhHhcLo=";
}
