FROM ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391 AS base
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl git jq libicu74 libssl3t64 libkrb5-3 liblttng-ust1t64 \
    tesseract-ocr tesseract-ocr-eng unzip xz-utils && rm -rf /var/lib/apt/lists/*
RUN curl -fsSLo /tmp/node.tar.xz https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-arm64.tar.xz \
    && echo '1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31  /tmp/node.tar.xz' | sha256sum -c \
    && tar -xJf /tmp/node.tar.xz --strip-components=1 -C /usr/local && rm /tmp/node.tar.xz
RUN mkdir /opt/actions-runner /opt/playwright /session \
    && curl -fsSLo /tmp/runner.tar.gz https://github.com/actions/runner/releases/download/v2.339.0/actions-runner-linux-arm64-2.339.0.tar.gz \
    && echo 'e129f0ffb318df105d5bfe077981e1e064fda500be5e9f115574f490d0e21429  /tmp/runner.tar.gz' | sha256sum -c \
    && tar -xzf /tmp/runner.tar.gz -C /opt/actions-runner && rm /tmp/runner.tar.gz
RUN curl -fsSLo /tmp/playwright.tgz https://registry.npmjs.org/playwright-core/-/playwright-core-1.65.2.tgz \
    && test "$(openssl dgst -sha512 -binary /tmp/playwright.tgz | openssl base64 -A)" = 'aHu9F46Mx5ha9iiB+VLZMUUtex3PBw4am9MHptc0IXaJhz++6YXsH96eEyThwCwMkIUiB8TdZcwXqnb3xKDzmA==' \
    && tar -xzf /tmp/playwright.tgz --strip-components=1 -C /opt/playwright \
    && node /opt/playwright/cli.js install-deps chromium webkit \
    && rm -rf /tmp/playwright.tgz /var/lib/apt/lists/*
RUN groupadd --gid 10001 runner && useradd -M -u 10001 -g runner -d /session/home runner
LABEL io.chromo.ci.image=1
ENV HOME=/session/home RUNNER_TOOL_CACHE=/session/tools \
    ACTIONS_RUNNER_HOOK_JOB_STARTED=/usr/local/bin/job-started.sh \
    DOTNET_EnableDiagnostics=0
USER 10001:10001
WORKDIR /session
ENTRYPOINT ["/usr/local/bin/runner.sh"]

FROM base AS tools
COPY --chmod=755 runner.sh job-started.sh /usr/local/bin/

FROM base AS prebuilt
USER root
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
RUN node /opt/playwright/cli.js install --only-shell chromium webkit
COPY --chmod=755 runner.sh job-started.sh /usr/local/bin/
USER 10001:10001
