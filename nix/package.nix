{
  lib,
  stdenv,
  nodejs_24,
  pnpm_12,
  pnpmConfigHook,
  fetchPnpmDeps,
  autoPatchelfHook,
  makeWrapper,
}:

let
  source = import ./source.nix { inherit lib; };
  pnpmDeps = import ./deps.nix {
    inherit lib fetchPnpmDeps pnpm_12;
  };
in
stdenv.mkDerivation {
  inherit (source) pname version src;
  inherit pnpmDeps;

  nativeBuildInputs = [
    nodejs_24
    pnpm_12
    pnpmConfigHook
    autoPatchelfHook
    makeWrapper
  ];
  buildInputs = [
    stdenv.cc.cc.lib
  ];

  # better-sqlite3 ships glibc and musl prebuilds; only the glibc one runs on
  # NixOS, but autoPatchelf still scans the unused musl artifact.
  autoPatchelfIgnoreMissingDeps =
    lib.optional stdenv.hostPlatform.isx86_64 "libc.musl-x86_64.so.1"
    ++ lib.optional stdenv.hostPlatform.isAarch64 "libc.musl-aarch64.so.1";

  # Keep the nixpkgs pnpm instead of letting pnpm fetch the version pinned in
  # package.json during the offline build.
  preBuild = ''
    export pnpm_config_manage_package_manager_versions=false
  '';

  buildPhase = ''
    runHook preBuild
    pnpm build
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    export pnpm_config_manage_package_manager_versions=false
    rm -rf node_modules apps/server/node_modules apps/dashboard/node_modules
    pnpm install --prod --offline --frozen-lockfile --trust-lockfile \
      --ignore-scripts

    mkdir -p $out/lib/nokoribi-bot/apps/server $out/lib/nokoribi-bot/apps/dashboard $out/bin
    cp -a node_modules package.json $out/lib/nokoribi-bot/
    cp -a apps/server/dist apps/server/node_modules apps/server/package.json \
      $out/lib/nokoribi-bot/apps/server/
    # pnpm's hoisted workspace link points at apps/dashboard; keep the target
    # present so the package has no dangling symlinks.
    cp -a apps/dashboard/package.json $out/lib/nokoribi-bot/apps/dashboard/

    makeWrapper ${nodejs_24}/bin/node $out/bin/nokoribi-bot \
      --add-flags "$out/lib/nokoribi-bot/apps/server/dist/main.mjs"

    runHook postInstall
  '';

  doCheck = false;
  dontStrip = true;

  meta = {
    description = "Nokoribi Bot: a Hono-based QQ bot server and its React dashboard";
    homepage = "https://github.com/Allenyou1126/nokoribi-bot";
    mainProgram = "nokoribi-bot";
    platforms = lib.platforms.linux;
  };
}
