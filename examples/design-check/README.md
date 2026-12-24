# Example: a design checked in CI

Invented data. CI (`.github/workflows/ci.yml`, step "Design check") runs both commands of this folder and keeps their
reports and pictures as the artifact `design-check`.

- `design.json`: three screens; "Home" and "Checkout" use the colour token `color.accent`, an alias of `color.blue`.
- `baseline/`: the approved pictures. The approval in `baseline.json` was made when this example was generated and names no person.
- `site/index.html`: an implementation of "Home".

```
layouthero check examples/design-check/design.json --baseline examples/design-check/baseline --out result
```

Change the value of `color.blue` and run it again: the report names the two screens and the exit code is 2. To accept
new pictures a person runs `layouthero check approve examples/design-check/design.json --baseline examples/design-check/baseline`
in a terminal and types the phrase it shows.

```
layouthero code compare examples/design-check/design.json --frame Home --dir examples/design-check/site --out result
```
