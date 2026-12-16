#!/bin/bash
# Creates a separate `testing` database and gives the application user
# access to it, so the test suite never touches your development data.
#
# The MySQL image runs this once, when the mysql-data volume is first
# initialised. To re-run it: `docker compose down -v` (deletes all data!) or
# run the two SQL statements below by hand.
#
# The root password is passed through MYSQL_PWD rather than on the command
# line. No `set -u` here: the image may source this file into its own shell.

MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" mysql --user=root <<SQL
CREATE DATABASE IF NOT EXISTS \`testing\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON \`testing\`.* TO '${MYSQL_USER}'@'%';
SQL
