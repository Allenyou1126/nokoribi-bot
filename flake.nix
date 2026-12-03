{
  description = "Nokoribi Bot: a Hono-based QQ bot server and its React dashboard";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAllSystems =
        function: nixpkgs.lib.genAttrs systems (system: function (import nixpkgs { inherit system; }));
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          package = pkgs.callPackage ./nix/package.nix { };
        in
        {
          default = package;
          nokoribi-bot = package;
        }
      );

      overlays.default = final: _prev: {
        nokoribi-bot = final.callPackage ./nix/package.nix { };
      };

      nixosModules.default =
        { lib, pkgs, ... }:
        {
          imports = [ ./nix/module.nix ];
          services.nokoribi-bot.package =
            lib.mkDefault
              self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        };
      nixosModules.nokoribi-bot = self.nixosModules.default;

      formatter = forAllSystems (pkgs: pkgs.nixfmt);

      checks = forAllSystems (
        pkgs:
        let
          package = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
          sample = nixpkgs.lib.nixosSystem {
            system = pkgs.stdenv.hostPlatform.system;
            modules = [
              self.nixosModules.default
              {
                system.stateVersion = nixpkgs.lib.trivial.release;
                services.nokoribi-bot = {
                  enable = true;
                  environmentFile = "/run/secrets/nokoribi-bot.env";
                  openFirewall = true;
                  qq = {
                    appId = "123456789";
                    appSecret = "test-app-secret";
                  };
                  oidc = {
                    issuer = "https://auth.example.invalid";
                    clientId = "nokoribi-bot";
                    clientSecret = "test-client-secret";
                    jwtSecret = "0123456789abcdef0123456789abcdef";
                  };
                  plugins.test = {
                    enabled = true;
                    value = 42;
                  };
                };
              }
            ];
          };
        in
        {
          package = package;

          package-smoke = pkgs.runCommand "nokoribi-bot-package-smoke" { } ''
            test -x ${package}/bin/nokoribi-bot
            test -f ${package}/lib/nokoribi-bot/apps/server/dist/main.mjs
            test -s ${package}/lib/nokoribi-bot/apps/server/dist/public/index.html

            (cd ${package}/lib/nokoribi-bot/apps/server && \
              ${pkgs.nodejs_24}/bin/node -e '
                const Database = require("better-sqlite3");
                const db = new Database(":memory:");
                if (db.prepare("select 1 as ok").get().ok !== 1) process.exit(1);
                db.close();
                require("@hono/node-server");
              ')

            touch $out
          '';

          module-eval =
            pkgs.runCommand "nokoribi-bot-module-eval"
              {
                configFile = sample.config.environment.etc."nokoribi-bot/nokoribi.config.json".source;
                serviceConfig = pkgs.writeText "nokoribi-bot-service.json" (
                  builtins.toJSON sample.config.systemd.services.nokoribi-bot.serviceConfig
                );
                tmpfiles = pkgs.writeText "nokoribi-bot-tmpfiles.json" (
                  builtins.toJSON sample.config.systemd.tmpfiles.rules
                );
                firewall = pkgs.writeText "nokoribi-bot-firewall.json" (
                  builtins.toJSON sample.config.networking.firewall.allowedTCPPorts
                );
              }
              ''
                grep -q '"appId": "123456789"' "$configFile"
                grep -q '"issuer": "https://auth.example.invalid"' "$configFile"
                grep -q '"test":' "$configFile"
                grep -q '"enabled": true' "$configFile"
                grep -q '"value": 42' "$configFile"
                grep -q 'nokoribi.config.json' "$tmpfiles"
                grep -q '/bin/nokoribi-bot' "$serviceConfig"
                grep -q '/run/secrets/nokoribi-bot.env' "$serviceConfig"
                grep -q '15156' "$firewall"
                touch $out
              '';
        }
      );
    };
}
