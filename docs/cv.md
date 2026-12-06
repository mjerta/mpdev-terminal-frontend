# The `cv` block

`cv` prints Maarten Postma's CV as a YAML document. Like `neofetch`, it is a
snapshot component in the scrollback rather than a collection of output strings.

## Data source

`src/app/terminal/cv/cv.model.ts` defines `CvProfile` and `CURRENT_CV`, a static
snapshot of the public LinkedIn profile captured on 2026-12-05. It also uses the
public NOVI bootcamp announcement and GitHub profile for the skills list. It is
not presented as a live LinkedIn sync and contains no email address or phone
number.

`src/app/terminal/cv/cv.source.ts` supplies the data through `CV_SOURCE`:

```text
cv command -> Terminal.showCv() -> CvSource.load() -> RenderLine(kind: "cv")
```

`StaticCvSource` resolves the constant today. A future backend or LinkedIn
adapter only needs to implement `CvSource.load(): Promise<CvProfile>` and replace
the `CV_SOURCE` provider; the command, scrollback and renderer stay unchanged.

## Rendering

`cv.yaml.ts` generates YAML from `CvProfile`, so there is no second hand-written
YAML document to drift out of sync. Dates and strings that need it are quoted,
prose uses folded blocks, and every rendered line is syntax-highlighted without
changing its text.

`cv.ts` captures the document once and reveals it one line at a time. Each frame
is a prefix of the finished YAML, reduced-motion users receive the full document
immediately, and changing the input later cannot rewrite an already printed CV.
The stylesheet wraps lines instead of allowing horizontal terminal scrolling.

Tests cover the source, YAML generation, highlighting, reveal boundaries,
component snapshots, the command registry, and the terminal integration.
