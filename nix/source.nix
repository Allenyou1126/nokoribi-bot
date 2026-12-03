{
  lib,
}:

let
  package = lib.importJSON ../package.json;
  ignoredDirectories = [
    ".agents"
    ".direnv"
    ".git"
    ".vscode"
    "data"
    "dist"
    "nix"
    "node_modules"
    "result"
  ];
  ignoredFile =
    name:
    name == "nokoribi.config.json"
    || lib.hasPrefix ".env" name
    || name == "flake.lock"
    || name == "result"
    || lib.hasSuffix ".log" name;
  filter =
    path: type:
    let
      name = baseNameOf path;
    in
    if type == "directory" then !(builtins.elem name ignoredDirectories) else !(ignoredFile name);
in
{
  pname = "nokoribi-bot";
  version = package.version;
  src = lib.cleanSourceWith {
    src = ../.;
    inherit filter;
  };
}
