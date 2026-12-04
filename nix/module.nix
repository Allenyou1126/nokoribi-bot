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

  # Keep every key in sync with ConfigSchema; checks.module-eval imports the
  # built config module and fails when these generated keys drift.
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
    auth = {
      inherit (cfg.auth) tokenTtlDays;
    };
    plugins = cfg.plugins;
  };

  templateValue = value: lib.hasInfix "\${" value;
  usesSecretTemplates = templateValue cfg.qq.appSecret;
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

    auth = {
      tokenTtlDays = mkOption {
        type = types.ints.unsigned;
        default = 90;
        description = "API token lifetime in days; 0 means the token never expires.";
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
    ];

    warnings =
      lib.optional (!usesSecretTemplates)
        "services.nokoribi-bot writes qq.appSecret to the Nix store. Use an environmentFile and \${VAR} templates to keep it out of the store.";

    users.groups.${cfg.group} = { };
    users.users.${cfg.user} = {
      isSystemUser = true;
      group = cfg.group;
      home = cfg.dataDir;
      createHome = false;
    };

    # The config contains the QQ credentials. root:group 0440 keeps it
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
