#!/bin/bash

# Check if the number of arguments provided is correct
if [ "$#" -ne 1 ]; then
  echo "Usage: $0 <input_file>"
  exit 1
fi

input_file="$1"
if [ ! -f "$input_file" ]; then
  echo "Environment documentation not found: $input_file" >&2
  exit 1
fi
if [ ! -r "$input_file" ]; then
  echo "Environment documentation is not readable: $input_file" >&2
  exit 1
fi

prefix="NEXT_PUBLIC_"

# Function to make the environment variables registry file based on documentation file ENVS.md
# It will read the input file, extract all prefixed string and use them as variables names
# This variables will have dummy values assigned to them
make_registry_file() {
  output_file=".env.registry"
  local var_names

  if ! var_names=$(
    set -o pipefail
    grep -oE "${prefix}[[:alnum:]_]+" "$input_file" | sort -u
  ); then
    echo "Unable to read environment documentation: $input_file" >&2
    return 1
  fi

  # Include the explorer's local wallet option alongside the shared registry.
  var_names=$(printf '%s\n' "$var_names" NEXT_PUBLIC_INJECTED_WALLET | sort -u)
  while IFS= read -r var_name; do
    echo "$var_name=__"
  done <<< "$var_names" > "$output_file"
}

# Save build-time defaults in the raw NAME=value format consumed by Next.js.
# make_envs_script.sh fills only unset keys from this snapshot; deployment
# values, including explicit empty strings, take precedence over these defaults.
# Function to save build-time environment variables to .env file
save_build-time_envs() {
  output_file=".env"

  # Check if file already exists and empty its content if it does or create a new one
  if [ -f "$output_file" ]; then
    > "$output_file"
  else
    touch "$output_file"
  fi

  env | grep "^${prefix}" | while IFS= read -r line; do
    echo "$line" >> "$output_file"
  done
}

make_registry_file || exit 1
save_build-time_envs
