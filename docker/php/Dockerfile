# syntax=docker/dockerfile:1

# Versions can be overridden from compose.yaml (PHP_VERSION / NODE_VERSION in .env).
ARG PHP_VERSION=8.4
ARG NODE_VERSION=24

###############################################################################
# base: PHP-FPM with the extensions Laravel needs and an app user whose
# UID/GID match the host user, so files created in the bind mount are yours.
###############################################################################
FROM php:${PHP_VERSION}-fpm-alpine AS base

ARG HOST_UID=1000
ARG HOST_GID=1000

ENV COMPOSER_HOME=/tmp/composer

WORKDIR /var/www/html

# Runtime libraries are kept; compilers and -dev headers are removed in the
# same layer so they never reach the final image.
# - OPcache is a shared extension up to PHP 8.4 and built in from 8.5 on, so
#   it is only installed when `php -m` does not already list it.
# - The final php -r line fails the build early if anything Laravel relies on
#   is missing (mbstring ships with the official image, so it is only checked).
RUN set -eux; \
    apk add --no-cache \
        fcgi \
        freetype \
        git \
        icu-data-full \
        icu-libs \
        libjpeg-turbo \
        libpng \
        libwebp \
        libzip \
        shadow \
        unzip; \
    apk add --no-cache --virtual .build-deps \
        $PHPIZE_DEPS \
        freetype-dev \
        icu-dev \
        libjpeg-turbo-dev \
        libpng-dev \
        libwebp-dev \
        libzip-dev; \
    docker-php-ext-configure gd --with-freetype --with-jpeg --with-webp; \
    docker-php-ext-install -j"$(nproc)" bcmath gd intl pcntl pdo_mysql zip; \
    if ! php -m | grep -qi '^zend opcache$'; then docker-php-ext-install opcache; fi; \
    pecl install redis; \
    docker-php-ext-enable redis; \
    apk del .build-deps; \
    rm -rf /tmp/pear ~/.pearrc; \
    php -r 'foreach (["bcmath","gd","intl","mbstring","pcntl","pdo_mysql","redis","zip","Zend OPcache"] as $e) { if (!extension_loaded($e)) { fwrite(STDERR, "missing extension: $e\n"); exit(1); } }'

# Re-map www-data to the host UID/GID. A UID or GID of 0 is ignored so the
# app user can never become root.
RUN set -eux; \
    if [ "${HOST_UID}" != "0" ] && [ "${HOST_GID}" != "0" ]; then \
        groupmod -o -g "${HOST_GID}" www-data; \
        usermod -o -u "${HOST_UID}" -g www-data www-data; \
    fi; \
    mkdir -p "${COMPOSER_HOME}"; \
    chown www-data:www-data /var/www/html "${COMPOSER_HOME}"

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
COPY docker/php/php-fpm.d/zz-app.conf /usr/local/etc/php-fpm.d/zz-app.conf
COPY --chmod=0755 docker/php/entrypoint.sh /usr/local/bin/laravel-entrypoint

ENTRYPOINT ["laravel-entrypoint"]
CMD ["php-fpm"]
