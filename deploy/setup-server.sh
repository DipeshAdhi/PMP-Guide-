#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 server for PM Ready.
#   Google Cloud (browser SSH):  sudo bash setup-server.sh
#   Plain VPS logged in as root: bash setup-server.sh   (add your SSH key to root first: ssh-copy-id root@IP)
# Installs Docker, turns on the firewall, swap, automatic security updates and fail2ban,
# and makes sure the login user can run Docker. Safe to run twice.
set -euo pipefail

if [[ $EUID -ne 0 ]]; then echo "Run with sudo:  sudo bash setup-server.sh"; exit 1; fi

# The person who will run PM Ready: the sudo user on Google Cloud, or a new user "pm" on a root-only VPS
if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != "root" ]]; then
  USER_NAME="$SUDO_USER"
  CREATE_USER=0
else
  USER_NAME=pm
  CREATE_USER=1
  if [[ ! -s /root/.ssh/authorized_keys ]]; then
    echo "No SSH key for root. On your Mac run:  ssh-copy-id root@YOUR_SERVER_IP   then run this again."
    exit 1
  fi
fi

echo "== Time zone and updates =="
timedatectl set-timezone Asia/Kathmandu
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get upgrade -y
apt-get install -y ufw fail2ban unattended-upgrades docker.io docker-compose-v2 git curl
dpkg-reconfigure -f noninteractive unattended-upgrades

if [[ $CREATE_USER -eq 1 ]]; then
  echo "== User '$USER_NAME' with the same SSH key as root =="
  id "$USER_NAME" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$USER_NAME"
  usermod -aG sudo "$USER_NAME"
  install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "/home/$USER_NAME/.ssh"
  install -m 600 -o "$USER_NAME" -g "$USER_NAME" /root/.ssh/authorized_keys "/home/$USER_NAME/.ssh/authorized_keys"
  echo "$USER_NAME ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$USER_NAME"
  chmod 440 "/etc/sudoers.d/90-$USER_NAME"
  echo "== SSH: keys only, no root login =="
  cat > /etc/ssh/sshd_config.d/99-pmready.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
  systemctl reload ssh || systemctl reload sshd
fi
usermod -aG docker "$USER_NAME"

echo "== Swap (2 GB safety buffer) =="
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 && echo 'vm.swappiness=10' > /etc/sysctl.d/99-swappiness.conf
fi

echo "== Firewall: only SSH, HTTP, HTTPS =="
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

systemctl enable --now docker fail2ban

echo
echo "Done. Log out and back in (close this SSH window and open a new one) so '$USER_NAME' can use Docker."
