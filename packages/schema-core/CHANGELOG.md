# @mockbench/schema-core

## 0.1.1

No changes in this release.

## 0.1.0

### Patch Changes

- c03c2ed: The request log now stores a query parameter or header named `__proto__` like any other key; it used to be dropped. Email detection during schema inference runs in linear time on any input, and no longer treats a domain with an empty label (`a@b..co`) as an email.
