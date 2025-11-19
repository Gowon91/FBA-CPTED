#!/bin/sh
set -e

# openssl이 설치되어 있지 않으면 설치
if ! command -v openssl >/dev/null 2>&1; then
    echo "openssl을 설치합니다..."
    apk add --no-cache openssl
fi

# SSL 인증서 디렉토리 생성
mkdir -p /etc/nginx/ssl

# 자체 서명 인증서가 없으면 생성
if [ ! -f /etc/nginx/ssl/self-signed.crt ] || [ ! -f /etc/nginx/ssl/self-signed.key ]; then
    echo "자체 서명 SSL 인증서를 생성합니다..."
    openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
        -keyout /etc/nginx/ssl/self-signed.key \
        -out /etc/nginx/ssl/self-signed.crt \
        -subj "/C=KR/ST=State/L=City/O=Organization/CN=localhost"
    echo "자체 서명 SSL 인증서가 생성되었습니다."
fi

# nginx 실행
exec "$@"
