#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 VPS for PM Ready. Run as root:
#   bash setup-server.sh
# It creates the user "pm", locks SSH to keys only, turns on the firewall,
# adds swap, automatic security updates, fail2ban, and Docker.
# Before running it, add your SSH public key to root (ssh-copy-id root@YOUR_IP).
set -euo pipefail

USER_NAME=pm

if [[ $EUID -ne 0 ]]; then echo "Run as root."; exit 1; fi
if [[ ! -s /root/.ssh/authorized_keys ]]; then
  echo "No SSH key found for root. On your Mac run:  ssh-copy-id root@YOUR_SERVER_IP   then run this again."
  exit 1
fi

echo "== Time zone and updates =="
timedatectl set-timezone Asia/Kathmandu
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get upgrade -y
apt-get install -y ufw fail2ban unattended-upgrades docker.io docker-compose-v2 git curl
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "== User '$USER_NAME' with sudo and the same SSH key as root =="
if ! id "$USER_NAME" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$USER_NAME"
fi
usermod -aG sudo,docker "$USER_NAME"
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "/home/$USER_NAME/.ssh"
install -m 600 -o "$USER_NAME" -g "$USER_NAME" /root/.ssh/authorized_keys "/home/$USER_NAME/.ssh/authorized_keys"
# sudo without a password for this user (it can only log in with your key)
echo "$USER_NAME ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$USER_NAME"
chmod 440 "/etc/sudoers.d/90-$USER_NAME"

echo "== Swap (2 GB safety buffer for a 2 GB server) =="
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

echo "== SSH: keys only, no root login =="
cat > /etc/ssh/sshd_config.d/99-pmready.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
systemctl reload ssh || systemctl reload sshd

systemctl enable --now docker fail2ban

echo
echo "Done. Keep this window open and, in a NEW terminal on your Mac, check you can log in:"
echo "    ssh $USER_NAME@$(curl -s -4 ifconfig.me || echo YOUR_SERVER_IP)"
echo "Root login and passwords are now off; from here on, use the '$USER_NAME' user."
