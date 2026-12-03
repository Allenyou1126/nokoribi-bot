{
  config,
  lib,
  pkgs,
  ...
}:

let
  inherit (lib)
    mkEnableOption
    mkIf
    mkOption
    types
    ;

  cfg = config.services.nokoribi-bot;

  configFile = (pkgs.formats.json { }).generate "nokoribi.config.json" {
    inherit (cfg) logLevel;
    server = {
      inherit (cfg.server) listen port;
    };
    database = {
      inherit (cfg.database) file;
    };
    qq = {
      inherit (cfg.qq) appId appSecret;
    };
    oidc = {
      inherit (cfg.oidc)
        refreshInterval
        expireInterval
        issuer
        clientId
        clientSecret
        jwtSecret
        callbackUrl
        scopes
        roleClaim
        ;
    }
    // lib.optionalAttrs (cfg.oidc.requiredRole != null) {
      inherit (cfg.oidc) requiredRole;
    };
    plugins = cfg.plugins;
  };

  templateValue = value: lib.hasInfix "\${" value;
  usesSecretTemplates =
    templateValue cfg.qq.appSecret
    || templateValue cfg.oidc.clientSecret
    || templateValue cfg.oidc.jwtSecret;

  httpUrl = value: lib.hasPrefix "http://" value || lib.hasPrefix "https://" value;
in
{
  options.services.nokoribi-bot = {
    enable = mkEnableOption "Nokoribi Bot";

    package = mkOption {
      type = types.package;
      default = pkgs.nokoribi-bot;
      description = "Nokoribi Bot package to run.";
    };

    user = mkOption {
      type = types.str;
      default = "nokoribi-bot";
      description = "Dedicated service user.";
    };

    group = mkOption {
      type = types.str;
      default = "nokoribi-bot";
      description = "Dedicated service group.";
    };

    dataDir = mkOption {
      type = types.str;
      default = "/var/lib/nokoribi-bot";
      description = "Persistent state directory; also the service working directory.";
    };

    environmentFile = mkOption {
      type = types.nullOr types.str;
      default = null;
      description = "Optional systemd EnvironmentFile (for example an agenix secret path).";
    };

    openFirewall = mkOption {
      type = types.bool;
      default = false;
      description = "Open server.port in the NixOS firewall.";
    };

    logLevel = mkOption {
      type = types.enum [
        "error"
        "warn"
        "info"
        "debug"
      ];
      default = "info";
      description = "Minimum log level written to the console.";
    };

    server = {
      listen = mkOption {
        type = types.str;
        default = "0.0.0.0";
        description = "Address to listen on.";
      };

      port = mkOption {
        type = types.port;
        default = 15156;
        description = "Port to listen on.";
      };
    };

    database = {
      file = mkOption {
        type = types.str;
        default = "./data/nokoribi.db";
        description = "SQLite database file; relative paths resolve against dataDir.";
      };
    };

    qq = {
      appId = mkOption {
        type = types.str;
        description = "QQ Bot App ID.";
      };

      appSecret = mkOption {
        type = types.str;
        description = "QQ Bot App Secret.";
      };
    };

    oidc = {
      issuer = mkOption {
        type = types.str;
        description = "OIDC issuer URL.";
      };

      clientId = mkOption {
        type = types.str;
        description = "OIDC client ID.";
      };

      clientSecret = mkOption {
        type = types.str;
        description = "OIDC client secret.";
      };

      jwtSecret = mkOption {
        type = types.str;
        description = "Secret used to sign session JWTs (at least 32 characters).";
      };

      refreshInterval = mkOption {
        type = types.ints.positive;
        default = 15 * 60;
        description = "Session refresh interval in seconds.";
      };

      expireInterval = mkOption {
        type = types.ints.positive;
        default = 24 * 60 * 60;
        description = "Session expiry interval in seconds.";
      };

      callbackUrl = mkOption {
        type = types.str;
        default = "/api/auth/callback";
        description = "OIDC callback URL; a path or an absolute URL.";
      };

      scopes = mkOption {
        type = types.listOf types.str;
        default = [ ];
        description = "OIDC scopes.";
      };

      roleClaim = mkOption {
        type = types.str;
        default = "roles";
        description = "Claim containing a flat array of roles.";
      };

      requiredRole = mkOption {
        type = types.nullOr types.str;
        default = null;
        description = "Role required for auth-protected API routes; null disables it.";
      };
    };

    plugins = mkOption {
      type = types.attrsOf types.anything;
      default = { };
      description = "Per-plugin configuration written to the JSON config.";
    };
  };

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion = cfg.qq.appId != "";
        message = "services.nokoribi-bot.qq.appId must not be empty.";
      }
      {
        assertion = cfg.qq.appSecret != "";
        message = "services.nokoribi-bot.qq.appSecret must not be empty.";
      }
      {
        assertion = httpUrl cfg.oidc.issuer;
        message = "services.nokoribi-bot.oidc.issuer must be an http(s) URL.";
      }
      {
        assertion = cfg.oidc.clientId != "";
        message = "services.nokoribi-bot.oidc.clientId must not be empty.";
      }
      {
        assertion = cfg.oidc.clientSecret != "";
        message = "services.nokoribi-bot.oidc.clientSecret must not be empty.";
      }
      {
        assertion = templateValue cfg.oidc.jwtSecret || lib.stringLength cfg.oidc.jwtSecret >= 32;
        message = "services.nokoribi-bot.oidc.jwtSecret must be at least 32 characters.";
      }
      {
        assertion = lib.hasPrefix "/" cfg.oidc.callbackUrl || httpUrl cfg.oidc.callbackUrl;
        message = "services.nokoribi-bot.oidc.callbackUrl must be a path or an http(s) URL.";
      }
      {
        assertion = lib.hasPrefix "/" cfg.dataDir;
        message = "services.nokoribi-bot.dataDir must be an absolute path.";
      }
      {
        assertion = cfg.environmentFile == null || lib.hasPrefix "/" cfg.environmentFile;
        message = "services.nokoribi-bot.environmentFile must be an absolute path.";
      }
      {
        assertion = cfg.database.file != "";
        message = "services.nokoribi-bot.database.file must not be empty.";
      }
      {
        assertion = cfg.oidc.roleClaim != "";
        message = "services.nokoribi-bot.oidc.roleClaim must not be empty.";
      }
      {
        assertion = cfg.oidc.requiredRole == null || cfg.oidc.requiredRole != "";
        message = "services.nokoribi-bot.oidc.requiredRole must not be empty when set.";
      }
    ];

    warnings =
      lib.optional (!usesSecretTemplates)
        "services.nokoribi-bot writes qq.appSecret/oidc.clientSecret/oidc.jwtSecret to the Nix store. Use an environmentFile and \${VAR} templates to keep them out of the store.";

    users.groups.${cfg.group} = { };
    users.users.${cfg.user} = {
      isSystemUser = true;
      group = cfg.group;
      home = cfg.dataDir;
      createHome = false;
    };

    # The config contains the QQ/OIDC credentials. root:group 0440 keeps it
    # readable by the service without making it world-readable.
    environment.etc."nokoribi-bot/nokoribi.config.json" = {
      source = configFile;
      mode = "0440";
      group = cfg.group;
    };

    systemd.tmpfiles.rules = [
      "d ${cfg.dataDir} 0750 ${cfg.user} ${cfg.group} -"
      "L+ ${cfg.dataDir}/nokoribi.config.json - - - - /etc/nokoribi-bot/nokoribi.config.json"
    ];

    networking.firewall.allowedTCPPorts = lib.mkIf cfg.openFirewall [
      cfg.server.port
    ];

    systemd.services.nokoribi-bot = {
      description = "Nokoribi Bot";
      wantedBy = [ "multi-user.target" ];
      after = [
        "network-online.target"
        "systemd-tmpfiles-setup.service"
      ];
      wants = [ "network-online.target" ];
      unitConfig = {
        StartLimitIntervalSec = 300;
        StartLimitBurst = 5;
      };
      serviceConfig = {
        Type = "simple";
        ExecStart = "${cfg.package}/bin/nokoribi-bot";
        Restart = "on-failure";
        RestartSec = "5s";
        TimeoutStopSec = "30s";
        User = cfg.user;
        Group = cfg.group;
        WorkingDirectory = cfg.dataDir;
        UMask = "0077";
        EnvironmentFile = lib.optional (cfg.environmentFile != null) cfg.environmentFile;
        NoNewPrivileges = true;
        CapabilityBoundingSet = [ "" ];
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateTmp = true;
        PrivateDevices = true;
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectControlGroups = true;
        RestrictAddressFamilies = [
          "AF_INET"
          "AF_INET6"
          "AF_UNIX"
        ];
        ReadWritePaths = [ cfg.dataDir ];
        StandardOutput = "journal";
        StandardError = "journal";
        SyslogIdentifier = "nokoribi-bot";
      };
    };
  };
}
