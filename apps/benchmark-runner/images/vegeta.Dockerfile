# syntax=docker/dockerfile:1.6
# Use the target architecture for both the interpreter and the static binary.
FROM scratch AS binary-amd64
ADD --checksum=sha256:e8759ce45c14e18374bdccd3ba6068197bc3a9f9b7e484db3837f701b9d12e61 https://github.com/tsenart/vegeta/releases/download/v12.13.0/vegeta_12.13.0_linux_amd64.tar.gz /vegeta.tar.gz
FROM scratch AS binary-arm64
ADD --checksum=sha256:950381173a5575e25e8e086f36fc03bf65d61a2433329b48e41e1cb5e4133bba https://github.com/tsenart/vegeta/releases/download/v12.13.0/vegeta_12.13.0_linux_arm64.tar.gz /vegeta.tar.gz
FROM binary-${TARGETARCH} AS binary

FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
RUN pip install --no-cache-dir --disable-pip-version-check 'requests>=2.31,<3' 'boto3>=1.34,<2'
RUN --mount=from=binary,source=/vegeta.tar.gz,target=/tmp/vegeta.tar.gz \
    tar -xzf /tmp/vegeta.tar.gz -C /usr/local/bin vegeta && vegeta --version
RUN useradd --create-home --shell /sbin/nologin runner && chown runner:runner /app
COPY --chown=runner:runner runner runner
USER runner
ENTRYPOINT ["python", "-m", "runner"]
