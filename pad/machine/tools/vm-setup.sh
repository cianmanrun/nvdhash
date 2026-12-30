#!/usr/bin/env bash
# For a dedicated, freshly provisioned Ubuntu 24.04 VM, after the probe.
set -euo pipefail
umask 022
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail 'Run with sudo.'
. /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 && $(dpkg --print-architecture) == amd64 ]] || fail 'Ubuntu 24.04 amd64 required.'
[[ -f /sys/fs/cgroup/cgroup.controllers ]] || fail 'cgroup v2 required.'
report=/sys/kernel/config/tsm/report
[[ -d $report && $(findmnt -n -T "$report" -o FSTYPE) == configfs ]] || fail 'Probe configfs-tsm before setup.'
gpu=$(nvidia-smi --query-gpu=name --format=csv,noheader)
[[ $gpu =~ ^NVIDIA[[:blank:]]H100([[:blank:]]|$) && $gpu != *$'\n'* ]] || fail 'One H100 required.'
cc=$(nvidia-smi conf-compute -f)
devtools=$(nvidia-smi conf-compute -d)
# 620 系驱动在 CC 状态后多输出一行 TDISP 模式。只接受 Disabled。
tdisp=$'\n''[[:blank:]]*TDISP[[:blank:]]Mode[[:blank:]]*:[[:blank:]]*Disabled[[:blank:]]*'
[[ $cc =~ ^[[:blank:]]*CC[[:blank:]]status[[:blank:]]*:[[:blank:]]*ON[[:blank:]]*($tdisp)?$ &&
   $devtools =~ ^[[:blank:]]*DevTools[[:blank:]]Mode[[:blank:]]*:[[:blank:]]*OFF[[:blank:]]*$ ]] ||
  fail 'Require CC ON and DevTools OFF before setup.'
if command -v docker >/dev/null; then
  containers=$(docker ps -aq)
  [[ -z $containers ]] || fail 'Do not restart Docker on a VM with existing containers.'
fi
root=/var/lib/selora-vm
[[ ! -L $root && ! -L $root/data ]] || fail 'Unexpected data path.'
if [[ -e $root/data ]]; then
  [[ -d $root/data && -z $(find "$root/data" -mindepth 1 -print -quit) ]] || fail 'The data directory is in use.'
fi
if systemctl is-active --quiet apt-daily.service || systemctl is-active --quiet apt-daily-upgrade.service; then
  fail 'Wait for the current APT job to finish, then recheck the kernel and the probe.'
fi

# Avoid scheduled kernel changes. Reassess security patches manually.
systemctl mask --now apt-daily.timer apt-daily-upgrade.timer
cat >/etc/apt/apt.conf.d/99-selora-vm <<'EOF'
APT::Periodic::Enable "0";
APT::Periodic::Unattended-Upgrade "0";
Unattended-Upgrade::Automatic-Reboot "false";
EOF
swapoff -a
systemctl mask swap.target
if awk '$1 !~ /^#/ && $3=="swap"{found=1} END{exit !found}' /etc/fstab; then
  [[ ! -e /etc/fstab.before-selora ]] || fail 'Review existing fstab backup.'
  sed -i.before-selora -E '/^[[:space:]]*[^#[:space:]]+[[:space:]]+[^[:space:]]+[[:space:]]+swap([[:space:]]|$)/s/^/# selora: /' /etc/fstab
  systemctl daemon-reload
fi
[[ $(wc -l </proc/swaps) == 1 ]] || fail 'Swap remains active.'
ulimit -c 0
printf '%s\n' '* - core 0' 'root - core 0' >/etc/security/limits.d/99-selora-vm.conf
# A piped core handler can ignore RLIMIT_CORE. Discard it on the host as well.
printf '%s\n' 'kernel.core_pattern = |/bin/false' 'fs.suid_dumpable = 0' >/etc/sysctl.d/99-selora-vm.conf
sysctl -p /etc/sysctl.d/99-selora-vm.conf

export DEBIAN_FRONTEND=noninteractive
install_pkgs() { apt-get install -y --no-remove --no-install-recommends "$@"; }
apt-get update
install_pkgs ca-certificates curl
tmp=$(mktemp -d)
trap 'rm -f "$tmp"/{docker.asc,nvidia.asc,libnvat.deb,nvattest.deb}; rmdir "$tmp"' EXIT
download() {
  curl --proto '=https' --proto-redir '=https' -fsSL "$1" -o "$tmp/$2"
  printf '%s  %s\n' "$3" "$tmp/$2" | sha256sum -c -
}
install -d -m 0755 /etc/apt/keyrings
if ! command -v docker >/dev/null; then
  download https://download.docker.com/linux/ubuntu/gpg docker.asc 1500c1f56fa9e26b9b8f42452a553675796ade0807cdce11975eb98170b3a570
  install -m 0644 "$tmp/docker.asc" /etc/apt/keyrings/selora-docker.asc
  echo 'deb [arch=amd64 signed-by=/etc/apt/keyrings/selora-docker.asc] https://download.docker.com/linux/ubuntu noble stable' >/etc/apt/sources.list.d/selora-docker.list
  apt-get update
  ce=5:29.9.3-1~ubuntu.24.04~noble
  install_pkgs docker-ce="$ce" docker-ce-cli="$ce" containerd.io=2.4.3-1~ubuntu.24.04~noble docker-compose-plugin=5.8.1-1~ubuntu.24.04~noble
fi
docker compose version
[[ $(docker version --format '{{.Server.Version}}' | cut -d. -f1) -ge 28 ]] || fail 'Docker Engine 28+ required for loopback publishing.'
options=$(docker info --format '{{json .SecurityOptions}}')
if [[ $options =~ rootless|userns ]]; then
  fail 'A dedicated rootful Docker engine without UID remapping is required for configfs.'
fi
toolkit=1.20.3-1
download https://nvidia.github.io/libnvidia-container/gpgkey nvidia.asc c880576d6cf75a48e5027a871bac70fd0421ab07d2b55f30877b21f1c87959c9
install -m 0644 "$tmp/nvidia.asc" /etc/apt/keyrings/selora-nvidia.asc
echo 'deb [arch=amd64 signed-by=/etc/apt/keyrings/selora-nvidia.asc] https://nvidia.github.io/libnvidia-container/stable/deb/amd64 /' >/etc/apt/sources.list.d/selora-nvidia.list
apt-get update
install_pkgs nvidia-container-toolkit="$toolkit" nvidia-container-toolkit-base="$toolkit" \
  libnvidia-container-tools="$toolkit" libnvidia-container1="$toolkit"
nvidia-ctk runtime configure --runtime=docker
systemctl enable docker
systemctl restart docker
docker info --format '{{json .Runtimes}}' | grep -q '"nvidia"'

# Also make the same NVML collector available for a second host probe.
repo=https://developer.download.nvidia.com/compute/cuda/repos/ubuntu2404/x86_64
download "$repo/libnvat_1.2.2.1780962352-1_amd64.deb" libnvat.deb ad3b3f0619a997ee81e61249c7add881df84d8427bb7f49d2db86660f24f5b11
download "$repo/nvattest_1.2.2.1780962352-1_amd64.deb" nvattest.deb fda9427638f39b48440af767c98439719b727879fb74441317e23440513602a6
install_pkgs "$tmp/libnvat.deb" "$tmp/nvattest.deb"
nvattest version
install -d -o 0 -g 0 -m 0700 "$root"
install -d -o 1000 -g 1000 -m 0700 "$root/data"
dpkg-query -W docker-ce docker-ce-cli containerd.io docker-compose-plugin nvidia-container-toolkit nvattest libnvat 2>/dev/null || docker version
printf '%s\n' 'Repeat the probe and verify the results before starting the VM services.'
