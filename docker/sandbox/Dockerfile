# DeepAudit Agent Sandbox
# 安全沙箱环境用于漏洞验证和 PoC 执行
# 集成各类安全扫描工具 (Semgrep, Bandit, Gitleaks, etc.)

FROM docker.m.daocloud.io/python:3.11-bullseye

LABEL maintainer="XCodeReviewer Team"
LABEL description="Secure sandbox environment for vulnerability verification and security scanning"

# 安装基本工具
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    sed -i 's|http://deb.debian.org/debian-security|https://snapshot.debian.org/archive/debian-security/20260901T000000Z|g' /etc/apt/sources.list && \
    sed -i 's|http://deb.debian.org/debian|https://snapshot.debian.org/archive/debian/20260901T000000Z|g' /etc/apt/sources.list && \
    rm -rf /var/lib/apt/lists/* && \
    apt-get -o Acquire::Check-Valid-Until=false -o Acquire::Retries=5 update && \
    apt-get -o Acquire::Retries=5 install -y --no-install-recommends \
    curl \
    wget \
    netcat-openbsd \
    dnsutils \
    iputils-ping \
    ca-certificates \
    git \
    unzip \
    jq \
    php-cli \
    openjdk-11-jdk-headless \
    ruby-full \
    build-essential \
    cmake \
    clang \
    llvm \
    && rm -rf /var/lib/apt/lists/*

ARG TARGETARCH

# 安装 Node.js (用于 JavaScript/TypeScript 代码执行 和 npm audit)
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    case "$TARGETARCH" in amd64) node_arch=x64 ;; arm64) node_arch=arm64 ;; *) exit 1 ;; esac \
    && curl -fsSL "https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-${node_arch}.tar.gz" \
        | tar -xz -C /usr/local --strip-components=1 \
    && npm config set registry https://registry.npmmirror.com \
    && rm -rf /var/lib/apt/lists/*

# 安装 Go (使用阿里云镜像)
ENV PATH=$PATH:/usr/local/go/bin
ENV GOPROXY=https://goproxy.cn,direct
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    curl -L "https://mirrors.aliyun.com/golang/go1.21.6.linux-${TARGETARCH}.tar.gz" -o go.tar.gz && \
    tar -C /usr/local -xzf go.tar.gz && \
    rm go.tar.gz

# 安装 Rust
ENV RUSTUP_HOME=/usr/local/rustup \
    CARGO_HOME=/usr/local/cargo \
    PATH=/usr/local/cargo/bin:$PATH
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --profile minimal && \
    chmod -R a+w /usr/local/cargo

# 安装 Python 安全工具
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    pip install --no-cache-dir -i https://pypi.tuna.tsinghua.edu.cn/simple \
    requests \
    httpx \
    aiohttp \
    beautifulsoup4 \
    lxml \
    pycryptodome \
    paramiko \
    pyjwt \
    python-jose \
    sqlparse \
    semgrep \
    bandit \
    safety

# 安装 Gitleaks
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    case "$TARGETARCH" in amd64) gitleaks_arch=x64; gitleaks_sha=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;; arm64) gitleaks_arch=arm64; gitleaks_sha=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;; *) exit 1 ;; esac && \
    curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_${gitleaks_arch}.tar.gz" -o gitleaks.tar.gz && \
    echo "$gitleaks_sha  gitleaks.tar.gz" | sha256sum -c - && \
    tar -xzf gitleaks.tar.gz && \
    mv gitleaks /usr/local/bin/ && \
    rm gitleaks.tar.gz

# 安装 TruffleHog
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    curl -sSfL https://raw.githubusercontent.com/trufflesecurity/trufflehog/main/scripts/install.sh | sh -s -- -b /usr/local/bin

ARG OSV_DB_ECOSYSTEMS="PyPI npm Go Maven crates.io RubyGems Packagist NuGet"

# 安装 OSV-Scanner
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    case "$TARGETARCH" in amd64) osv_sha=57f5f728d1d2e5fe74c38e9e900d3ce707316b206360cfc3a798eb997d183b1f ;; arm64) osv_sha=883a9bd165b837e92a745ec87d7a307d663420009f553d1a78415a399a7d63fc ;; *) exit 1 ;; esac && \
    curl -fsSL "https://github.com/google/osv-scanner/releases/download/v2.8.1/osv-scanner_linux_${TARGETARCH}" -o /usr/local/bin/osv-scanner && \
    echo "$osv_sha  /usr/local/bin/osv-scanner" | sha256sum -c - && \
    chmod +x /usr/local/bin/osv-scanner

# 下载 OSV 离线漏洞数据库（可按需通过 --build-arg OSV_DB_ECOSYSTEMS 缩小）
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    for eco in $OSV_DB_ECOSYSTEMS; do \
      mkdir -p "/opt/osv-db/osv-scalibr/$eco" && \
      curl -fsSL --retry 3 "https://osv-vulnerabilities.storage.googleapis.com/$eco/all.zip" -o "/opt/osv-db/osv-scalibr/$eco/all.zip" && \
      test -s "/opt/osv-db/osv-scalibr/$eco/all.zip" && \
      python3 -m zipfile -l "/opt/osv-db/osv-scalibr/$eco/all.zip" >/dev/null; \
    done

# 安装 Opengrep
RUN unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && \
    case "$TARGETARCH" in amd64) opengrep_arch=x86; opengrep_sha=c5c4eaa125fb86348107e90faedee4fb8dfcd69b02eede3d035a7dd798e73a74 ;; arm64) opengrep_arch=aarch64; opengrep_sha=135a399a546e555f386dec49fd66ccd4a569245d0e304b0109974c98d97470ca ;; *) exit 1 ;; esac && \
    curl -fsSL "https://github.com/opengrep/opengrep/releases/download/v2.2.0/opengrep_linux_${opengrep_arch}" -o /usr/local/bin/opengrep && \
    echo "$opengrep_sha  /usr/local/bin/opengrep" | sha256sum -c - && \
    chmod +x /usr/local/bin/opengrep

# 创建非 root 用户
RUN groupadd -g 1000 sandbox && \
    useradd -u 1000 -g sandbox -m -s /bin/bash sandbox

# 创建工作目录
RUN mkdir -p /workspace /tmp/sandbox && \
    chown -R sandbox:sandbox /workspace /tmp/sandbox

# 设置环境变量
ENV HOME=/home/sandbox
ENV PATH=/home/sandbox/.local/bin:$PATH
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=/opt/osv-db

# 限制 Python 导入路径
ENV PYTHONPATH=/workspace

# 切换到非 root 用户
USER sandbox

WORKDIR /workspace

# 默认命令
CMD ["/bin/bash"]

