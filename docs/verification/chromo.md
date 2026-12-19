# Chromo verification

These results compare the local changes with `c4737b9b`. Proofs below are manual arguments about the indicated implementations under stated assumptions. The refresh test pins its decision body so a change requires review. The other proofs need review whenever the code or assumptions change.

## Performance and scope

The [Library test](../../tests/browser/library-pages.pw.ts) generates 10,000 rows including repeated IDs, missing artists and unavailable recordings. It checks the original positions on both pages after changing filters and sort keys. To time the same action, put that test and its [fixture helper](../../tests/browser/fixtures/playlist.ts) in both checkouts. Run the following command from each repository root.

```sh
CHROMO_TIME_PAGES=1 npm run test:browser -- tests/browser/library-pages.pw.ts \
  --workers=1 --project=chromium-desktop --project=webkit-desktop
```

The local fixture alternates next and previous in playlist order. After 50 warmup clicks, it times 50 batches of 10 clicks and checks the DOM after each one. The numbers below are per-click medians from two runs per revision, in baseline, candidate, candidate, baseline order. They exclude page paint, network time and initial import.

| Desktop engine | Baseline | With cached rows and counts |
| --- | --- | --- |
| Chromium | 0.71 and 0.72 ms | 0.34 and 0.33 ms |
| WebKit | 2.1 and 1.9 ms | 0.5 and 0.3 ms |

A separate Chromium benchmark ran only the row calculation in a production React component returning no DOM. For a stable 10,000-entry playlist, the median fell from 340–404 µs to about 0.5 µs per warm render. Sorting by artist raised the old median to 1,375–1,516 µs. The cached median remained near the timer resolution at 0.5 µs. The first render, changed playlist, new search and new sort still require work. The 100× threshold was reached for this isolated calculation. The table gives the measured effect on interaction time.

The same harness with 10,000 synthetic timed lines measured 9.4–10.0 µs for the local lyric tier calculation and React render before reuse and about 0.4 µs after. With 100 lines the difference was at most 0.2 µs. This stress case cannot predict playback frame rate.

**Imports.** Two isolated Node 24 runs alternated 100 imports per revision after four warmups. Each import parsed and validated the same 10,000 rows with simulated HTTP responses. With 200 batches the median fell from 12.83 to 10.94 ms and from 11.08 to 9.04 ms. The corresponding 95th percentiles fell from 18.90 to 16.59 ms and from 13.89 to 11.21 ms. With two batches, medians differed by less than 0.1 ms. In an earlier 20-sample trial alongside browser tests, the 200-batch 95th percentile rose from 81 to 114 ms. Tail behavior under contention is still uncertain. These measurements exclude provider latency.

### Playback costs

Each column gives the range of two warm medians in microseconds, using the same four-run order. The stage measurement used production React with synchronous DOM updates, changing the clock on each render. Font selection used the real hook, a covered ASCII sample and a mocked asset failure. Each test used 25 batches after 30 warmups. Batches used 10 baseline updates for 1,600 lines, 50 for 100 lines, and 500 for cached updates to reduce timer quantization. The two versions agreed on 112 rendered states per engine and the asset request sequence.

| Work per update | Chromium before | Chromium after | WebKit before | WebKit after |
| --- | ---: | ---: | ---: | ---: |
| Untimed stage, 100 lines | 28 | 2 | 20–40 | 2 |
| Untimed stage, 1,600 lines | 400–410 | 8–8.2 | 300 | 8 |
| Font selection, 100 lines | 98 | 0.6 | 320–340 | Below resolution |
| Font selection, 1,600 lines | 1,510 | 0.4 | 5,200 | Below resolution |
| Demo WAV creation on replay | 5,380–5,520 | 10.8–12.6 | 6,000–11,200 | 30 |

Demo WAV measurements cycled through all five pitches for 17 batches of five original or 500 cached calls. They exclude decoding, playback and URL creation. All bytes and media types agreed on both passes through the five pitches and on two calls with an uncached pitch. First play still synthesizes the waveform. Keeping all five costs up to 2,560,220 bytes of retained waveform data, excluding browser overhead. The build entry grew from 188.52 to 188.76 kB gzipped.

### Assigning overlapping lyrics

In Node 24, two runs of [separateOverlaps](../../shared/lyric-timeline.ts) alternated the order of the two implementations over 24 batches each, discarding three for warmup. Times below are median microseconds per call with already sorted input. Each run also compared the same 25,000 seeded examples for output, reuse of input objects, in-place ordering and callback order.

| Cues | Before | After |
| --- | ---: | ---: |
| 100 consecutive | 3.15–3.20 | 2.43–2.45 |
| 1,600 consecutive | 48.25–54.38 | 37.35–41.59 |
| 1,600 overlapping with distinct starts | 2,009–2,076 | 69.26–73.99 |
| 1,600 starting together | 1,581–1,755 | 69.57–79.33 |
| 1,600 with just the first cue ending early | 2,221–2,319 | 74.90–79.39 |
| 800 long cues followed by 800 short cues | 1,326–1,348 | 72.03–72.25 |

The last two cases use starts 0 through 1,599 ms. Long cues last 1,600 ms and short cues last one millisecond. At `bb0a920e` the search kept the earliest historical end even after that slot had been reassigned. The first short cue could therefore force repeated scans of hundreds of occupied slots. Tracking the earliest end **before the last assigned slot** cut these two cases by 39–45× and 21–22× respectively compared with that intermediate implementation.

The largest gain over the original baseline in this table is 29.6×. At 10,000 simultaneous starts the speedup was 148–175×, beyond the 1,600-line input limit of the measured lyric providers. The worst case remains quadratic. For example, repeatedly freeing slots in descending order can force new scans from the beginning.

### Cover recognition

The [worker](../../typography/recognize.py) was measured against the baseline implementation, which is byte-identical to the one in the approved V22 revision `4b8592d8`. Both local Python 3.12 runs used 15 alternating batches per input, dropping the first two. Times are median microseconds per call. Contrast cases use seeded grayscale noise and a solid border. The band detector used six separated rows of synthetic lettering. The overlap score uses two 144 × 32 masks after resizing.

| Operation | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Contrast mask, 140 × 24 | 490–510 | 53–58 | 8.9–9.3× |
| Contrast mask, 800 × 130 | 15,899–15,971 | 189–191 | 83.7–84.0× |
| Contrast mask, 960 × 230 | 34,313–35,821 | 294–321 | 111.6–116.6× |
| Flat lettering regions, 960 × 960 | 13,589–14,685 | 1,030–1,180 | 12.4–13.2× |
| Connected ink width | 5,324–5,503 | 1,992–2,056 | 2.7× |
| Mask overlap sums | 768–784 | 151–152 | 5.1× |

A separate check used rendered text on a solid RGB background. At 800 × 130 the median dropped from 9.93 to 0.34 ms (29×). At 960 × 230 it dropped from 21.01 to 0.63 ms (33×). Python-traced peak allocation at the larger size fell from 10,806,232 to 442,297 bytes. This measurement excludes native allocations. The result above 100× is specific to the large noisy grayscale crop.

With eight synthetic faces and the label `BBBBB`, the final comparison took 53.7 versus 25.2 ms on Python 3.12 and 37.0 versus 13.3 ms on Python 3.11. These numbers include reading and rendering the specimens. They exclude OCR, catalog compilation and process startup. No additional heavy library import was introduced.

### Worker font coverage

For each installed Fontsource regular WOFF2 subset, the benchmark used the best character map and the catalog's range builder. It timed all subsets of a family per batch, excluding font loading. The mixed pass tried “FIELD NOTES”, “Bésame Mucho”, “星の光”, “شمس”, “秋の夜長” and “MUSIC”, including unsupported combinations. The distributed pass took the code points at zero-based positions floor(i × length / 15) for i from 0 through 14. Each row below is the median of 15 post-warmup batches, alternating order. Both versions made the same decisions.

| Noto Sans JP, 125 subsets | Python | Baseline µs | Candidate µs | Speedup |
| --- | --- | ---: | ---: | ---: |
| Six mixed titles per subset | 3.11 | 2,604 | 880 | 2.96× |
| Six mixed titles per subset | 3.12 | 2,244 | 904 | 2.48× |
| 15 distributed code points per subset | 3.11 | 3,127 | 435 | 7.18× |
| 15 distributed code points per subset | 3.12 | 3,356 | 429 | 7.82× |

On 5,000 synthetic ordered ranges, checking a string made from the first points of the last 15 ranges took 6.17 versus 2,991 µs on Python 3.11 and 4.50 versus 2,912 µs on Python 3.12. The first range is 32 through 126. The remaining ranges have width four and start at 1,000 + 6i, counting i from zero. Missing points can still require a complete scan. These are lookup costs only.

### Browser font coverage

Two local Node 24 runs compared [fontCovers](../../shared/typography.ts) against the original search. Range j contains the two points starting at 65536 + 3j. Character i, counting from one, uses the start of range (i × stride) modulo the range count. All queries were hits. Each run alternated implementation order over 15 batches, discarded the first two and took the median. The table reports time per call on synthetic text, excluding rendering and network time.

| Ranges | Characters | Stride | Calls per batch | Original ms | Candidate ms | Speedup |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5,000 | 500 | 7 | 8 | 1.13–1.67 | 0.061–0.090 | 18.4× |
| 25,000 | 1,000 | 21 | 1 | 12.75–18.76 | 0.176–0.214 | 72.5–87.6× |
| 25,000 | 4,096 | 6 | 1 | 60.44–78.83 | 0.516–0.742 | 106.3–117.2× |
| 25,000 | 8,192 | 3 | 1 | 174.91–186.37 | 0.969–1.173 | 158.9–180.6× |

An earlier version checked the entire array up front. Ten characters at the start of a 5,000-range font took 22.36 µs instead of 1.10 µs. The final implementation uses direct search for at most 16 characters or 32 ranges. Short cases still showed small timing differences in both directions. One character near the end of 5,000 ranges took 6.89 versus 7.22 µs in the first run and 9.55 versus 9.01 µs in the second. There is no demonstrated speedup for every input.

### All handwritten code

The goal is at most 18,249 lines. The baseline is 36,499. The working tree has 36,440, down 59 lines. The app group fell from 16,258 to 16,224. Tests fell from 12,300 to 12,264. Tools, workers and remaining configuration rose from 7,941 to 7,952.

Count nonblank physical lines in tracked files plus new nonignored files, once per path. Include TS, TSX, CSS, Python, MJS, shell, YAML, HTML, JSONC, Dockerfiles, package and Python dependency manifests, TypeScript and CI policy configuration, public headers and routes, and the handwritten [feedback function](../../drizzle/0011_typography_feedback_quota.sql). Exclude generated Drizzle output, lockfiles, data, licenses, assets, documentation and ignored run artifacts. Strip CSS block comments and skip lines starting with a language comment marker after trimming. This is an estimate because multiline strings and mixed comments can resemble code. The app group includes src, server, functions, shared, the SQL function and index.html. The tests group includes tests and Python test modules.

Consolidation and the subsequent changes removed 442 net lines from the earlier 36,882-line candidate. The remaining gap is 18,191 lines. Repeated runs of at least six trimmed lines account for 52 surplus lines, down from 107 at baseline. Even keeping just one copy of each distinct trimmed baseline line would leave 27,555 lines, 9,306 above target. Such deletion would break the code. Reaching the goal requires changes beyond exact deduplication. No equivalence proof currently supports retiring the tested workflows or removing their assertions.

## Verification boundary

Local verification passed type checking, lint, migration checks, build, 401 Vitest cases, 92 typography tests with 52 subtests on both Python 3.11 and 3.12, ten archived runner tests and both Pages smoke modes. The eight Chromium and WebKit profiles each ran 109 browser cases. Of the 872 distinct combinations, 850 passed, 16 private mascot cases lacked local SVGs, and six non-desktop profiles skipped the desktop-only audio visualization. There were no browser failures. All 218 Chromium desktop and WebKit mobile combinations retained traces. Two complete runs matched by project, file, title and outcome. The subsequent server retry change was checked by unit, differential and Pages tests. The guest browser fixtures simulate provider requests.

The local full matrix combined the two traced profiles with three additional Chromium profiles and three WebKit profiles using a local silent output after the audio analyser. The desktop frequency test passed. The WebKit run was interrupted with three compact cases outstanding. Rerunning those three against the same guest build completed the inventory. The [Linux browser matrix](https://app.circleci.com/pipeline/4e5379d8-483f-4743-af22-4d5bcb7c4b37) at `e7f572b4` used the unmodified browser harness. All four jobs passed with 850 passes and 22 skips in total. The subsequent OCR lockfile and integration test changes did not touch browser sources, fixtures, dependencies or configuration. After changing the lane search, seven lyric and provider scenarios passed in all eight profiles with local output silenced and tracing enabled. Both Pages smoke modes passed again. The [full Linux rerun](https://app.circleci.com/pipeline/6454a6e5-92ad-4501-8cde-ac4d74b58748) at `0e3c1abf` passed with 850 passes and 22 skips. The subsequent changes affect the Python worker, tests outside the browser suite and this report.

Live provider behavior, deployment rehearsal and the private 100-cover comparison remain unverified. The classifier changes have local differential coverage. The approved 4,201-face archive and its pinned digest were unavailable, so the managed 100-cover gate still applies before release. New timing checks do not cover every workflow. The existing build still warns about a JavaScript chunk over 500 kB.

## Historical regressions

The discovery inventory at baseline includes 556 reachable commits, 58 pull requests and one issue. Grouping the source, test and workflow changes by stable Git patch ID produced 378 groups and left 102 individual commits, including merges, outside that comparison. Of 263 commits flagged by subject, 254 mapped to 208 groups and nine remained individual. A subject match or repeated patch does not establish a distinct defect. After the replays, 138 groups flagged by subject and 108 more groups identified through tests still need review. The remaining 155 groups were outside those filters.

Each row below failed with pre-fix logic in isolation and passed with current code. The replay substituted the affected module, function or decision from the fix's parent while retaining the current test harness. When old data shapes differed, the harness projected the old output onto the tested observation, such as text versus word spans. The cold-start replay called the original two-argument controller with the same CPU and memory inputs. The rows represent 79 revisions. Repeated fixes can share the same failing behavior. Both migration commits had the same pre-fix target code. The catalog number fixes cover two different evidence sources. Full historical coverage and discovery of all implicit rules remain open.

| Fix | Failing behavior | Property |
| --- | --- | --- |
| `a1bd277c` | An intentional cap blocked a valid refresh | [Refresh decision](../../tests/playlist-refresh.test.ts) |
| `dc302c8e` | A rejected session never renewed | [Bounded retry](../../tests/playlist-batches.test.ts) |
| `d4d57854` | An older Apple link lost its album | [Song and storefront matching](../../tests/playlist-batches.test.ts) |
| `13396cb4` | A wrong recording ID excluded the reviewed album | [Sequence identity](../../tests/reviewed-album-presentation.test.ts) |
| `38016066` | A whole phrase appeared word-timed | [JSON timing](../../tests/lyric-properties.test.ts) |
| `f7a1243d` | Backing vocals lost their duration | [TTML timing](../../tests/lyric-properties.test.ts) |
| `3cfdbfea` | A lyric extended past the next voice | [Source and voice timing](../../tests/lyric-properties.test.ts) |
| `98b22d83` | A delayed clock sample switched sources mid-phrase | [Forward and backward handoffs](../../tests/lyric-lookup.test.ts) |
| `691d9c96`, `b3864b1c` | An extra routing parameter passed migration checks | [Mocked migration target](../../tests/foundation.integration.test.ts) |
| `ebd6797b` | Only one of two credits survived the region limit | [Shared OCR roles](../../typography/test_recognition.py) |
| `77ceb052` | A shared credit lost the individual boxes | [Credit order and translation](../../typography/test_recognition.py) |
| `caf3da2e` | Split titles went unrecognized | [Fragment geometry](../../typography/test_recognition.py) |
| `b3921177` | A matching encrypted Clerk binding failed preflight | [Issuer, candidate host and branch tip](../../tests/pages-release-guard.test.mjs) |
| `05e9bb33` | Reading the storage getter crashed Spotify return | [Blocked session storage](../../tests/playlist-batches.test.ts) |
| `d82caf09` | Chinese character cues collapsed into a single line | [Five phrases at three timing gaps](../../tests/visualizer.test.ts) |
| `e09d8a75` | Word spans broke contextual shaping | [Cue boundaries across six scripts](../../tests/lyric-properties.test.ts) |
| `41a91212` | A font lacking required glyphs appeared as an available match | [Remove one glyph at a time](../../tests/typography.integration.test.ts) |
| `2d39e279` | A modified face appeared as the original | [Separate treatment and base face](../../tests/typography.integration.test.ts) |
| `8c2d7177` | Conflicting variants of the same family passed review | [Variant order and case](../../tests/typography.integration.test.ts) |
| `e825bb73` | Reprints counted as independent evidence | [Publication identity](../../tests/typography.integration.test.ts) |
| `4de1e382`, `375ab7c7` | A complete program with a conflicting catalog number matched | [Album and track evidence, ranges and duration limits](../../tests/open-album-artwork.test.ts) |
| `af24d0d5` | Valid assignments using the issued runner settings failed validation | [JIT identity and lifecycle fields](../../scripts/ci/test_guards.py) |
| `ff7fd44e` | A runner could start with an incorrect rendering thread count | [Thread limits](../../scripts/ci/test_guards.py) |
| `5c8d1617` | Cold starts incorrectly used the running CPU limit | [Startup and active CPU boundaries](../../scripts/ci/test_guards.py) |
| `0521c9b9` | Corroborated Art Tracks lost artist and album labels | [Two channel formats and conflicting evidence](../../tests/playlists.test.ts) |
| `b28bccc0` | Protected preview hid opted-in public metadata | [Origin, binding and opt-in combinations](../../tests/foundation.integration.test.ts) |
| `3d61a5e5` | Another signed-in account could not import a public playlist | [Public YouTube host variants](../../tests/foundation.integration.test.ts) |
| `a9f50941` | The opted-in import owner saw no LRCLIB capability | [Account and lyric opt-in combinations](../../tests/foundation.integration.test.ts) |
| `9b579407`, `2385d598` | Overlapping cover colors reduced muted text contrast to 4.4875 | [66 convex combinations of three backdrop tones](../../tests/album-theme.test.ts) |
| `f7bfb18d`, `f955d89a`, `cc1ac75c`, `bc58ed6e` | Neutral pixels displaced the prominent blue on a dark cover | [Three pixel multiplicities with fixed proportions](../../tests/album-theme.test.ts) |
| `a0e9393c` | Generated album colors gave text contrast below 7 | [64 album identities across four surfaces](../../tests/album-theme.test.ts) |
| `e613be30` | Disconnected marks with overlapping horizontal spans were treated as joined | [Contact, gaps and threshold intensities](../../typography/test_recognition.py) |
| `85d4bc2e` | Tall frame rules became part of the title | [Four rule characters at the edges and inside the text](../../typography/test_recognition.py) |
| `a7ff49cd` | Rectification clipped accents above fitted glyphs | [Three accent positions](../../typography/test_recognition.py) |
| `429ee093` | A weak full reading suppressed supported title fragments | [Confidence on either side of 0.80](../../typography/test_recognition.py) |
| `ae18aaff`, `2ceb21f7` | Contrast recovery was absent or ran out of time | [Three initial OCR durations under deskew timeouts](../../typography/test_recognition.py) |
| `9e850f7e` | Zero advances caused a logarithm domain error before ranking | [Alternate a usable and an unusable specimen](../../typography/test_recognition.py) |
| `1290daf4` | Unrestricted nearest variants displaced other families | [Family sizes from zero through 30 and both input orders](../../typography/test_recognition.py) |
| `a9a60587` | Accented Latin text was ranked without the shaping engine | [ASCII and accented text with and without RAQM](../../typography/test_recognition.py) |
| `210827f0` | Repeated observations of one edition inflated confidence and could cross splits | [One edition with 1, 188, 189 or 250 observations](../../typography/test_evaluate_knowledge.py) |
| `0ce98542` | Rounding changed the precision decision at 188 perfect editions | [188 and 189 distinct editions with and without duplicate observations](../../typography/test_evaluate_knowledge.py) |
| `6e277f91` | The same image could reappear in one split and empty typeface labels could pass validation | [Image reuse across splits and invalid labels](../../typography/test_corpus.py) |
| `2b182c01` | A cached success hid replacement of a pinned OCR language pack | [Same-size and different-size replacement](../../typography/test_ocr_models.py) |
| `61962a79` | A transient download timeout stopped pack installation | [Timeout and HTTP 503 recover, HTTP 403 stops](../../typography/test_ocr_models.py) |
| `cbe28b86` | A cold index reread a cache entry before it was visible, and mixed runs could publish results | [Uncached descriptors](../../typography/test_recognition.py) and [model, catalog and artwork changes](../../typography/test_corpus.py) |
| `170bc724` | Weak primary reads prevented confident secondary title recovery | [Confidence boundaries with and without corroboration](../../typography/test_recognition.py) |
| `023c2637` | A retry could advance the personal override version | [Repeat the same write with every cyclic permutation of its fields](../../tests/typography.integration.test.ts) |
| `6ae758c0` | Removing artwork left derived data accessible | [Remove the grant, the image or both](../../tests/typography.integration.test.ts) |
| `2c4790be` | A profile could be saved after analysis permission was withdrawn | [Revoke analysis during hashing with and without a cached snapshot](../../tests/typography.integration.test.ts) |
| `d9ec0e0a` | A cached snapshot could disclose OCR after publication rights changed | [Revoke publication during hashing with and without a cached snapshot](../../tests/typography.integration.test.ts) |
| `a324cbf8` | Withdrawing a reviewed claim left the original job stale | [Withdraw each role while keeping the other reviewed](../../tests/typography.integration.test.ts) |
| `e83c7e42` | A worker retained a result after permission was withdrawn | [Revoke a grant while the worker waits to publish](../../tests/typography.integration.test.ts) |
| `eaf3820b` | A worker completed a job for obsolete inputs | [Change the artist before or during recognition](../../tests/typography.integration.test.ts) |
| `514f56b9` | A worker still processed a role with a reviewed rendering | [Add a reviewed face or approved mark before or during recognition](../../tests/typography.integration.test.ts) |
| `9d7056ea` | A resolved title allowed caching while artist recognition was pending | [Read a split job before and after completion](../../tests/typography.integration.test.ts) |
| `05d79575` | Completed recognition could be publicly cached for 45 seconds | [Read a completed profile with an artwork grant](../../tests/typography.integration.test.ts) |
| `0b1d73d1` | A profile without pending work or a model was cached on return | [Check no-store on each edition read](../../tests/typography.integration.test.ts) |
| `6960a09f` | A remote job ignored the source retry deadline or requeued an invalid image | [Three delayed retries and three terminal rejection cases](../../tests/typography.integration.test.ts) |
| `cf2739f9` | A remote worker could claim a job requiring a local file | [Pending and exhausted local jobs with both worker selections](../../tests/typography.integration.test.ts) |
| `8c540da1` | Scheduled revocation restricted a job but left its derived snapshot | [Revoke permission through scheduling, import and profile reads](../../tests/typography.integration.test.ts) |
| `f79a5199` | An exact edition ignored later barcode observations | [Add, repeat and extend barcode evidence without creating aliases](../../tests/typography.integration.test.ts) |
| `dc237e64` | A rejected region supplied the weight of an accepted font | [Compare weights 300 and 650 for both title and artist](../../tests/typography.integration.test.ts) |
| `ef684e9c` | An exact observed edition rejected its first approved artwork | [First attachment, mismatched metadata and subsequent withdrawal](../../tests/typography.integration.test.ts) |
| `ef028548` | A public cache could preserve a revoked font for five minutes | [Conditional requests before and after deactivation](../../tests/typography.integration.test.ts) |
| `7ba25f12` | Shared streaming aliases displaced the original cover reference | [Import the legacy links, then check the original and expanded editions](../../tests/typography.integration.test.ts) |
| `3f5234ec` | The review filter omitted artist rendering when a title used fallback | [Reverse the order of the two roles](../../typography/test_review.py) |
| `c493e42c` | Unrelated text could hide a missed title box | [Vary the overlapping region among title, artist and other text](../../typography/test_review.py) |
| `abfd0e93` | Generated player comparisons omitted the album font | [Check all four device and version combinations in both capture modes](../../typography/test_review.py) |
| `acee307a` | Reviews could be shown for unrelated builds | [Vary either build and check empty and matching captures](../../typography/test_review.py) |
| `1827126f` | An opted-in production owner could lose Spotify when public YouTube was disabled | [Vary both flags, credentials, account and origin](../../tests/foundation.integration.test.ts) |
| `b9bd477b` | A delayed token held the settings requests past their deadline | [Cancel before or during both token reads](../../tests/foundation.integration.test.ts) |
| `f840c981` | Procedural titles selected a font available only through a remote provider | [Cross active status with local availability](../../tests/typography.integration.test.ts) |

Thirteen more revisions have byte-identical changes to the affected implementations. For each group, the changed paths under server, scripts, src and shared match. Each file has the same bytes at both the parent and the fix as its counterpart. These are duplicate implementations, counted once in the replay table.

| Replayed commit | Same implementation before and after |
| --- | --- |
| b3921177 | 6bf056a6 |
| b28bccc0 | c76d4353 |
| 0521c9b9 | 1122fc97 |
| 3d61a5e5 | 91a928d5 |
| 375ab7c7 | ddde4581, e21761f1, 0f010c78 |
| 4de1e382 | 47f0f875, 33d30f14, f34f208e |
| cf2739f9 | d18915c8, 8d7f3c9b |
| 6960a09f | 46b6a993 |

For the capture replay, the parent looked up a review by edition alone. The replay used that decision in the current capture helper. The cover reference replay restored the old reference list on the current manifest. The original MusicBrainz release returned a null profile. For the frame-rule replay, the parent parsed TSV inside its OCR subprocess wrapper. The replay feeds those same rows directly to the original parser body. For the shortlist, the replay applies the original nearest-12 selection to the same candidate stream. The two timeout replays use a simulated clock. Each row covers the described defect only.

A separate local check exercised 50,000 generated identities with record numbers 0 through 49,999 and fixed artist 19. Minimum observed contrast ratios were 7.0818 for ink, 4.8001 for muted text, 6.0000 for accents, 3.4000 for borders, 7.0000 on accents and 4.6000 against individual backdrop tones. This finite check leaves other identities and continuous blends open.

The historical [Mac runner tests](../../scripts/ci/test_guards.py) also exposed a baseline failure. Commit `51776b0e` retired the production job on GitHub. The archived validator correctly rejects that workflow. Its positive test now reads the original approved workflow from `1a2395ee` in local Git history. A shallow checkout without that commit cannot run the positive fixture. The negative test uses the current file. No runner policy, deployment digest or job changed.

## Playlist refresh

[Production decision](../../src/studio/StudioViews.tsx) · [Executable cases and source guard](../../tests/playlist-refresh.test.ts) · [Browser fixture](../../tests/browser/apple-import.pw.ts)

**Claim.** A completed import can replace the saved playlist. A partial import may replace it exactly when it reached Chromo’s cap and would not shorten a previously complete list.

**Domain.** Inputs are ordinary validated playlist records with stable fields, dense arrays, and completion in {complete, partial}. The limit marker is absent or true. A warning is a string or absent. The result is normal return or rejection by throwing. This proof concerns the synchronous decision. It assumes the caller supplies the right records and accurate limit marker.

**Proof by exhaustive partition of the implementation.** Let C mean the result is complete, P the previous list is complete, L the marker is true, and S the new array length is strictly smaller. Each is Boolean. Every pair of lengths maps to exactly one value of S, including equal lengths. No other use of either length occurs. The warning is read only after the decision.

| Disjoint inputs | Executed path | Result |
| --- | --- | --- |
| C | First return | Accept |
| ¬C ∧ ¬L | Second guard short circuits | Reject |
| ¬C ∧ L ∧ P ∧ S | The loss flag is true | Reject |
| ¬C ∧ L ∧ ¬(P ∧ S) | Second return | Accept |

The rows partition all 16 Boolean valuations into groups of 8, 4, 1, and 3. The implementation assigns the loss flag exactly P ∧ S. Normal return is therefore C ∨ (¬C ∧ L ∧ ¬(P ∧ S)), equivalent by absorption and De Morgan’s law to C ∨ (L ∧ (¬P ∨ ¬S)). This is the claim. The remaining path throws the supplied warning, including an empty string, or the fallback if absent. No path mutates an input. The source guard flags changes requiring renewed review. This is a deductive proof by cases, with executable regression checks.

The broader claim that **every partial refresh preserves the previous list** is false. A previous capped list of 10,000 entries and a new capped list of 10,000 entries with a changed first title give C=false, L=true, S=false. The fixture observes the replacement and then verifies that a provider failure preserves it. Commit `a1bd277c` changed the earlier guard, which rejected both cases.


## Library and import equivalence

**Library.** Assume immutable React playlist inputs, the fixed demo list, a stable browser locale, and standard dense arrays of validated records. Let F(p,q,s) be the ordered sequence of (entry, original index) pairs and both availability counts for playlist p, normalized filter q, and sort s. Each operation reads only those inputs. Each sort writes only its fresh pair array. With empty q, every entry passes because its required title is a string and every string contains the empty string. Omitting that filter is equivalent. Counts do not depend on q or s.

For every render, a missing or invalidated memo computes F directly. With unchanged dependencies, the cached value equals F by substitution of equal inputs. No consumer mutates the pairs, and their object identities never serve as keys. The rendered page is the same slice of F, or the full sequence for an export. This proves the result by induction over renders, including discarded caches. The playlist producer replaces imported snapshots on refresh. In-place edits to entries or a live change of default locale would invalidate the assumptions.

**Import.** Assume ordinary validated arrays, standard JavaScript operations with sufficient memory, and a fresh private accumulator per call. Let K be the cap. Before a batch that can continue, the accumulator A is the exact concatenation of prior accepted batches and |A| < K. Initially A is empty. Validation and cancellation occur before writes. For new batch B, the new length before truncation is n = |A| + |B|. Appending in order until K gives precisely prefix(K,A ++ B), including duplicates. The original complete branch accepts exactly when completion is complete and n ≤ K. In that case the prefix is the full result. Otherwise the original truncated prefix and progress count are unchanged. The limit comparison uses n ≥ K and all other limit flags are unchanged. A continued batch therefore restores the induction hypothesis.

Only a number escapes through the progress callback. If it throws, the new partial result has already been assigned, as before. A failed request or validation before append leaves the previous result intact. An abort propagates. Once a result escapes by return there is no subsequent write. This proves equivalence for each finite batch sequence, including the request bound. The old implementation copied each growing prefix up to twice per batch. The new one visits each appended entry once.

## Authorization SDK loader equivalence

Assume normal browser APIs, a stable global document, and provider SDKs with the declared shapes. The new factory has two closed instantiations. Substitute the arguments and rename its local SDK variable. For Apple the ready target reduces to document, the event to musickitloaded, and the read to window.MusicKit. For Google the target is the newly created script, the event is load, and the read is the optional Google OAuth access. Each call site supplies its original script URL and error text. Each factory call allocates a distinct pending slot, initially undefined.

The relation between old and new state pairs the pending slot, installed listeners, timer, script, and pending promise per provider. It holds at initialization. A load with an SDK returns that SDK. With no SDK but a pending promise it returns the same promise. Otherwise both register the same timer, ready and error listeners and append one script. Success clears the timer and listeners before resolving. Error, timeout and readiness without the SDK perform the same cleanup, remove the script and reject. Both clear the slot on settlement via finally. Thus each possible input preserves the relation and produces the same effects, so by induction every finite event trace agrees. Authorization and cancellation after loading are unchanged.

## Playback clock updates

The lyric tier depends only on the lyric kind, presence of an untimed transcript and the set of vocal cue kinds. In the scan, after each prefix, the two flags indicate whether that prefix contains a word or line cue respectively, excluding translations and romanizations. This follows from the initial false flags and the single flag set on each eligible cue. Once both are true no suffix changes the answer.

For immutable lyric snapshots the result is constant between replacements, independent of playback position. The local player keys the calculation by the selected lyrics. The YouTube player keys it by the actual stage lyrics, including transitions to and from missing clock data. As in the Library proof, recomputation and reuse return the same scalar by equality of the input snapshot. Both badge and stage see that scalar. This proof does not cover mutation of a published lyric object.

### Untimed rendering and font selection

Assume immutable lyric and font records, React's dependency comparison, stable built-ins and no external mutation of the lyric subtree. In [LyricStage](../../src/visualizer/LyricStage.tsx) the plain branch reads only the lyrics, reading preference, reduced motion, constant labels and the pure language function. Each input line contributes exactly one paragraph with its existing key, language, label and text. The section is non-null exactly for plain lyrics. The missing-lyrics branch has a disjoint discriminant. Thus memoizing the same element on the three input values preserves the branch and paragraph sequence, including transitions between kinds. A discarded cache runs the original construction. Playback position affects none of these expressions.

In [useTypographyFont](../../src/visualizer/typography.ts), let S be text after the selected case mapping and NFC normalization. For a missing font, both eligible face and hash are absent. For a present face failing coverage of S, both are again absent. For a covering face, [preferredFontHash](../../shared/typography.ts) returns its full hash or the subset hash. The schema requires both to be nonempty strings whenever present. Hence the test for a defined hash selects exactly the previously eligible face. The sample, coverage and hash depend only on font, text and case. Manual lyric selection first checks force-reading, manual face coverage and automatic reading face. The memo includes all four values it reads.

Induct on committed renders. At the first render both versions select the same face and hash by the cases above. On each later render, every memo either recomputes those expressions or reuses the value for equal inputs. The effect depends on the same face identity and hash, so the same transitions start and release loads. For the same sequence of load outcomes, the displayed family and failure flag agree. Changing a face's coverage in place would invalidate this proof. Asset availability and scheduling across network requests are outside the claim.

### Glyph coverage

Let C be an immutable array accepted by [fontCoverage](../../shared/typography.ts). Membership for a code point q means that some pair (a, b) in C satisfies a ≤ q ≤ b. The schema bounds each endpoint and the array length, but allows inverted, overlapping and unsorted pairs. An unconditional binary search is unsound. For example, searching [(65, 65), (1, 1), (2, 2)] for 65 by discarding the lower half at the middle pair misses the first entry.

For a batch, [glyphTest](../../shared/typography.ts) starts with scanned = 0 and previous = −1. The invariant is that the first scanned pairs are valid, disjoint and strictly increasing, and previous is their last upper endpoint or −1 for an empty prefix. An extension requires the next start to exceed previous and its end to be at least its start. Incrementing scanned and assigning that end preserves the invariant. All failure paths leave the prefix valid. Since each extension consumes one pair and the array length is at most 25,000, the scan terminates and midpoint addition fits in 32 bits.

If q exceeds previous, the prefix cannot contain q. Otherwise the binary search keeps every possible prefix hit inside [low, high). A start greater than q excludes that pair and everything to its right. An end less than q excludes that pair and everything to its left. Each step strictly shrinks the interval or returns a witness. On a miss the loop examines the unseen suffix, even after a gap. It returns true only on a witness, falls back to the original existential test on any invalid extension, or exhausts the array. Thus each call agrees with the original for any earlier sequence of queries. Small batches use the original test directly. Both paths still accept default-ignorable characters. No index survives the batch.

String iteration in fontCovers and the script and adjacent sets yields one code point per item. Filtering preserves order, and the same sequence passes to subset selection, including the variation-selector exception. Local comparisons included 10,000 generated batches, 46,875 lookups over every ordered triple of pairs with endpoints 65 through 69 followed by a sorted tail in three query orders, and 294 cases spanning the thresholds, maximum range count, lone surrogates and Unicode boundaries. The [persistent property](../../tests/typography.integration.test.ts) compares positive and negative coverage with linear search.

Both players pass the result of useLyricTypographyPreferences for the same lyric object previously supplied to useLyricRoleFonts. For each role the two constructions started empty, traversed the same lines and annotations in order, retained the first nonempty preview and appended the same separator and NFC text. Induction on that sequence gives identical sample strings. Neither consumer writes to the result. Each of the four calls still selects the same role for the sample, override and published face, in the same hook order.

### Handoff counterexample

The assertion that a forward handoff during an active cue requires a sample within 150 ms of the cue's start is false. A valid word cue starts at 1,000 ms with words at 1,500 and 1,600 ms. From 1,000 to 1,499 ms, [atLyricBoundary](../../src/visualizer/sources.ts) returns true. The first word has yet to start. At 1,600 ms it returns false even though only 100 ms have passed since the first word started. The second word is active. The [generated cases](../../tests/lyric-properties.test.ts) preserve both behaviors. No optimization may substitute a single cue-start comparison.

For a forward sample the implementation takes the conjunction over all vocal lanes. A silent lane passes. A line cue requires a different sounding index and an elapsed time at most 150 ms. A word cue requires the preceding sample to be before the first word, the new sample to be no later than 150 ms after that word's start, and either a lead-in or an active first word. These cases exhaust the discriminants. Backward seeks and untimed input take the early returns.

### Demo audio

For [demoAudio](../../src/visualizer/demo.ts), fix the platform's numeric functions and standard immutable Blob behavior. Let W(p) be the original 44-byte header followed by the 256,000 signed samples for pitch p. The synthesis loop is unchanged. A miss returns W(p) and stores a private full-length slice only for a key created at module initialization. A hit returns a fresh full-length slice with the same media type. By induction over calls, each of the five slots is empty or contains exactly W(p) for its key. No call creates a new key, exposes the stored object, or retains a caller's URL. Thus subsequent calls and revocation of earlier URLs preserve the invariant. The browser measurement compared all 512,044 bytes per call against baseline on both engines.

## Lyric lane assignment

Assume dense arrays of plain records with finite timestamps and a deterministic numeric end callback that leaves those records and their order intact. The [implementation](../../shared/lyric-timeline.ts) and baseline perform the same stable in-place sort. Prove the following by induction on the number of accepted lines for each key. The array `ends` stores the baseline slot ends in order. The fields `start` and `slot` identify the last assignment, and `earliest` is the minimum end strictly before that slot. All slots beyond the last assignment started strictly earlier than that assignment. Initially the array is empty, the minimum is infinity and the sentinel start is less than any input.

Let t be the next start. If t equals the previous start, every slot before the last assignment was ineligible at that same time and has not changed. The last slot fails the strict start test, even if its duration is zero. Every slot after it started before t by induction. If t is later, every prior slot meets the strict start test. When t is below the prefix minimum, no slot before the last assignment can have ended. Otherwise the implementation restarts at zero. These cases justify both the starting index and the single tie exclusion in the loop.

The local minimum starts at infinity for an empty prefix and at the saved minimum for a skipped prefix. Each unsuccessful comparison adds exactly that end to the minimum. The first eligible slot or append position therefore matches the baseline. A nonzero explicit vocal assignment returns before invoking the callback in either implementation. On success only the selected slot changes, so the accumulated minimum is exactly the minimum before it. On a tie the selected index strictly increases. On a later start every unchanged slot started earlier. This restores all induction hypotheses. The callback order, object reuse and generated parallel lanes follow from choosing the same index on every step.

The [availability test](../../tests/lyric-properties.test.ts) checks all 64 masks of six prior slots with simultaneous and staggered starts. An additional comparison against the baseline enumerated 513,916 traces of zero through six lines. It reversed all nondecreasing start lists over {0, 1, 2} with independently chosen ends from {absent, 0, 1, 2, 3}. Sorted inputs, callback order, returned values and reuse of the input records matched.

For each prefix, `groupLanes` stores exactly the subsequence of accepted records per key, in first occurrence order, by appending once per accepted record. The vocal path keeps the original filter, sort and cache. Voice-scoped ends include all records. Source-scoped ends always fall back to the original array, as they did with an empty map. This assumes plain data fields with no observable getters.

## Provider responses and playback listeners

[Playlist requests](../../server/playlist-import.ts) preserve the target, method, headers, body, abort signal and redirect policy at each call site. Assume standard fetch semantics and no external mutation of the request URL. For successful responses each path parses JSON once. Invalid success JSON and transport errors yield provider unavailability. The remaining cases partition the status codes.

| Status | Result in both versions |
| --- | --- |
| 400 | Reauthorize for Spotify accounts, unavailable elsewhere |
| 401 | Reject Apple credentials, reauthorize Spotify or private YouTube, unavailable for public YouTube |
| 403 | Playlist forbidden unless YouTube reports a quota or configuration error. Quota takes priority, then configuration, then forbidden |
| 404 | Playlist missing |
| 429 | Rate limited |
| Other unsuccessful response | Unavailable |

These are the arguments and branches of the shared request function. The YouTube decoder still treats malformed 403 details as an empty reason list. This proves equality of the provider decisions for the same response stream, excluding exact microtask scheduling. A differential check matched 108 cases across six request modes.

In [Player](../../src/visualizer/Player.tsx) the listener object has ten distinct own enumerable string keys, none an array index. Both enumerations therefore visit the same insertion order as the old lists. No code mutates the object. Setup and cleanup receive identical event names and callback references, including the shared time update and seek completion handler.

## Import capabilities and account cancellation

For authenticated calls from allowed HTTPS origins in production, let O mean a valid configured owner, M a match between that owner and the authenticated user, and C a canonical origin. Let S and Y mean the respective Spotify and public YouTube flags equal the string `true` with a valid credential for that provider. Then the returned Spotify bit is O ∧ M ∧ C ∧ S. The public YouTube bit is O ∧ Y. All other bits are false.

[Environment parsing](../../server/env.ts) returns null for an invalid owner or when neither flag is enabled. Both formulas are false in those cases. Otherwise the parser includes the Spotify ID exactly for S, and both the YouTube key and public permission exactly for Y. It omits private YouTube and Apple credentials in production. In the [capabilities branch](../../server/api.ts), the [Spotify redirect](../../server/spotify-playlists.ts) exists exactly for C under the HTTPS assumption. The public YouTube expression reduces to (M ∨ Y) ∧ Y = Y. A local check exercised the actual handler on 972 combinations of two flags (absent, false, true), three fields (owner and two credentials, each absent, invalid or valid), two users and two origins. The [integration suite](../../tests/foundation.integration.test.ts) retains 24 production combinations.

For [token reads](../../src/session-token.ts) assume an ordinary pending promise, a standard abort signal and a progressing event loop. An already aborted signal throws before token acquisition. Otherwise the abort listener is registered synchronously before the getter runs. If abort dispatch reaches it before a token reaction settles the wrapper, rejection with the signal reason wins. Later settlement cannot replace the result. Cleanup removes the listener. Both [preferences](../../src/studio/preferences.ts) and [overrides](../../src/studio/account-song-overrides.ts) await that wrapper before transport, so rejection prevents the request. This establishes ordering, with no wall-clock bound on a blocked event loop. Replacing either await or both with the old direct token read reproduced the failure.

The combined digest for these six files is `6d38e7d6ced076acf2e1705bd0d6171dd2d399c125e67fa075429f6e0ab8249d`.

```sh
shasum -a 256 server/{env,api,spotify-playlists}.ts src/session-token.ts src/studio/{preferences,account-song-overrides}.ts | shasum -a 256
```

## Retry deadline counterexample

With a 60,000 ms deadline, the old guard could observe 59,999 ms, decide to block, then observe 60,000 ms and return zero seconds. All three providers reproduced this violation of the positive delay contract. At 1,001 ms remaining the same drift could report one second instead of two. The [boundary test](../../tests/lyric-lookup.test.ts) covers 1, 999, 1,000 and 1,001 ms remaining.

For [lookupGate](../../server/retry-after.ts), assume ordinary finite integer millisecond readings and representable deadlines. Each instance starts with no active request and deadline zero. At entry the single clock reading gives a difference d. If d is positive, the result is ⌈d/1000⌉ ≥ 1 and the state is unchanged. Otherwise an active request yields one second without mutation. Only an idle, expired instance can set the flag and reach the fetch. This transition is synchronous. Each admitted request clears the flag in its finally block. A deferral stores the current reading plus 1,000 times the same positive provider delay. Unison retains the pending status on pending replies. LRCLIB and Unison take the maximum of the deadline and the finish time plus 250 ms. Lrc.red leaves the deadline unchanged.

These transitions preserve the old flag and deadline by induction when clock readings agree during each decision. The changing-clock case intentionally uses entry time for both comparison and delay. Across 3,120 simulated calls, including pairs started concurrently, provider results and fetch counts agreed on stable clocks. A clock crossing the deadline now yields one second at the earlier decision instant for all three providers.

## Recognition equivalence

These arguments concern the actual functions in [recognize.py](../../typography/recognize.py). Assume nonempty, positive-size grayscale masks as returned by the worker and specimen renderer, standard Pillow operations and ordinary immutable inputs during each call. OCR comparison holds for identical engine responses and clock decisions. A faster stage can leave more time for a later retry. The argument does not establish identical timing or the result of a deadline race.

**Contrast.** In `observed_mask`, taking the first and last rows and both edge columns of the interior produces the same multiset as visiting each outer edge in the old order. This preserves duplicate contributions from a one-row or one-column crop. Median and median absolute deviation depend only on the multiset. Let H(v) count intensity v, b be the background median and p the original polarity. Each pixel contributes d(v) = (v − b)p. Traversing the 256 bins in increasing intensity for p = 1, decreasing for p = −1, orders d nondecreasingly. For zero-based rank k, the first cumulative count greater than k gives exactly element k of the expanded sorted list, including ties and half-integer b. The same 38 cutoff, contrast fraction and minimum of 30 define the binary table. Summing H over selected bins counts precisely the white pixels. A zero count is equivalent to an empty bounding box. All other masks pass the identical 65% limit before the same crop. This removes the per-pixel sort and distance list.

**Bands and connectivity.** Every maximal run of nonzero bytes has exactly one leftmost start and exclusive end returned by the greedy byte pattern in `runs`. This also covers a run ending at the last byte. Flat masks contain only 0 and 255, so counting 255 per row equals summing histogram bins 128 through 255. Each nonempty column in the projection corresponds to one true flag in the old scan. Counting runs therefore counts the same islands. The glyph path retains its original BOX projection, including its rounding for very tall masks. In `longest_joined_run`, map (x, y) to offset (y + 1)(width + 2) + x + 1. The eight offsets enumerate the original neighbors plus possible zero border bytes. Those bytes cannot meet the threshold of 96. By induction on the flood fill, the same connected component is marked exactly once. Both extrema shift by one column, preserving the width and final ratio.

**Ranking.** For every byte pair, v ↦ v/255 is increasing. Applying the lookup after the darker or lighter operation yields exactly the old per-pixel minimum or maximum. Both sums see the same row-major sequence of floats, preserving summation and ties. The descriptor uses the same row slices, adjacent pairs and transposed columns. The shared source reader preserves path, size limit and digest validation at both call sites. For each candidate list the first requested confident title still has priority, with artist selection only for artist-only requests. The same rule applies before retries, after retries and during rotation.

**Coverage.** Assume ordinary immutable sequences of integer interval pairs, as produced by [ranges](../../typography/catalog.py). The [worker](../../typography/recognize.py) starts with an empty interval. For each character it skips control and format categories as before. Every other accepted character lies inside a previously confirmed interval, a newly probed interval or an interval found by exhaustive search. For more than 16 intervals and a point past the fourth end, binary search probes the first end at least as large as the point in an ordered catalog. The cutoff only selects a search strategy. Even when ends are unordered the probe must pass both inclusive bounds. Any miss falls through to the original existential check. The saved interval is updated only to a real containing pair on a successful iteration. By induction, the result is true exactly when every required character has coverage, including vacuous acceptance of an empty string. The cache lasts one call.

For each Python version a comparison enumerated 67,081 combinations of zero through three ranges over A–C with zero through three characters from A, B, C, Z, newline and zero-width space. Another 12,000 seeded comparisons exercised larger, shuffled, overlapping and descending ranges including non-BMP code points. The [property test](../../typography/test_recognition.py) checks widths around the search cutoff and both interval endpoints against explicit sets.

**Stroke descriptor.** On the worker’s byte masks, lookup in `INTENSITY` returns the same floating-point division for each value. For each 48-element row, mapping subtraction over the row and its one-place suffix produces exactly 47 adjacent differences. Chaining the row iterators in order and taking absolute values preserves the flat sequence passed to the original sum. There is no cross-row difference or intermediate row sum.

**Checks.** Both Python versions matched all 65,536 byte pairs, 512 small threshold masks, 1,500 generated mask, band and descriptor examples, 3,000 crop checks, 500 region checks and 250 larger mask comparisons. Cold indices and all fields of 62 rankings across eight generated faces matched, as did ten full reports with fixed OCR readings. The [regression suite](../../typography/test_recognition.py) retains the confidence, contact, mask density and historical cases. The differential checks used the same seeds on both runtimes.

## Replacing the OCR lockfile

At `e7f572b4`, [read_lock](../../typography/ocr_models.py) cached parsed records by path. After verifying a pack containing `old`, replacing its lockfile with one naming the digest of `new` left that old pack accepted. The same lock bytes at a fresh path rejected it. This disproves the assumption that a path determines a fixed set of pins. The [regression](../../typography/test_ocr_models.py) failed against that revision and passed after removing the cache.

For each install or verification call, assume a readable, trusted lockfile that stays fixed during that call. The first read now parses the bytes at the supplied path. The path is used exactly once for that read and no result is retained between calls. With unchanged contents this gives the same records as a fresh parse of the previous implementation. Each language still requires membership in the reviewed list and the same size and digest checks. When the file changes between calls, the next call uses the new records. This does not guarantee atomicity against concurrent file replacement or establish that the lockfile itself is trustworthy.

In 72 generated cases with stable locks, all decisions matched a fresh parse. Reading the file on every call has a cost. Across 29 measured batches a synthetic 1 KiB pack took 77.56 µs versus 65.82 µs previously. A 4 MiB pack took 2.66 ms versus 2.69 ms. These are medians including the pack check. The smallest pinned language pack is 961,404 bytes.

## Source identity and test equivalence

The following command identifies the 22 implementation files reviewed together. The expected result is `cee546d038a1f50e0326cb8c004344651190c903ff080a9ccdbf6bf27f0bf597`. Recheck the affected arguments after any change.

```sh
shasum -a 256 src/studio/{StudioViews.tsx,YouTubePlayer.tsx,apple-authorization.ts,youtube-authorization.ts,provider-sdk.ts} \
  src/visualizer/{Player.tsx,LyricStage.tsx,demo.ts,typography.ts} shared/lyric-timeline.ts \
  server/{playlist-import,apple-playlists,spotify-playlists,youtube-playlists,retry-after,lrc-red,lrclib,unison}.ts typography/recognize.py shared/typography.ts server/env.ts typography/ocr_models.py | shasum -a 256
```

The shared playback prop type contains exactly the 16 identical declarations from the outer and inner props. Each intersection retains the other declarations, including different optionality for source readiness. Type checking passed and erasing the types produced identical JavaScript before and after that extraction. Inlining the [YouTube fixture](../../tests/browser/fixtures/playlist.ts) at each of ten sites gives the same four awaited actions in the same order. Every site passes its original URL, including the distinction between music and www hosts.

The [storage fixture](../../tests/mock-storage.ts) allocates a fresh empty map per test. Each set replaces exactly one value, each removal deletes exactly one key, and reads return the mapped string or null. By induction over these operations its map and both previous maps agree after every common operation sequence. Spotify uses only the three methods. The timing tests retain their map size checks. The guest prefix is a pure function of an absent account ID and always evaluates to `chromo:song:v1:guest:`. All 400 Vitest names, multiplicities and outcomes matched after consolidation. The new procedural font check adds one case. For an authored direction, the [repository](../../server/db/typography.ts) selects candidates only from active rows of the current catalog with matching classification and a non-null local render hash. The loop can select only from that result. For each selected row that hash takes precedence over the remote hash in `authorizedFont`. Thus a remote-only row cannot supply the inspired face. This does not establish that an asset with a given hash is present on disk or cover other resolution paths.

The [fetch fixture](../../tests/mock-fetch.ts) queues one reply per argument in order, passing through existing responses and serializing plain objects once. The [upload helpers](../../tests/browser/fixtures/media.ts) preserve file names, payloads, exact input labels and media types. Each delayed action keeps its own promise and resolver. Import and lyric fixtures still install their routes before the actions they intercept. The typography helpers create separate directories, edition keys, fonts, reviewed faces and completed jobs with the test's original parameters. Cleanup hooks capture the corresponding paths and keys per test. The comparison against the previous candidate retained all 397 Vitest names and outcomes and added the deadline and lane properties. Matching inventories cannot by themselves prove every assertion equivalent.

The [raw environment](../../server/env.ts) derives 15 binding names from the existing auth, database and mail schemas. The union applies optional string values before parsing. The other fields, including the queue, remain explicit. A TypeScript equality check compared the keys and the mapped property types of all 38 fields with the baseline interface. The emitted JavaScript was byte-identical with comments removed.

For the test cleanup changes, the installed PGlite async disposer awaits close and the Vitest spy disposer calls mockRestore. Lexical scopes end at the old finally boundaries, including the inner digest spies before the next profile request. Exceptions still trigger cleanup. If a body and its cleanup both throw, explicit resource management retains both errors instead of masking the first. The test fails in either case. The catalog helper issues the same update and key predicate at 16 sites. The feedback helper preserves the owner, role, edition, text, kind and evidence. JSON serialization omits undefined evidence. All 399 previous Vitest names and results remained present, with one additional glyph property. For the historical timing replay, all 15 combinations failed on the parent of `d82caf09` and passed on the current implementation.

The licensed font fixture generates the same face, hashes the same file and accepts the two original notice strings. Only the catalog tests add the display classification. Each test still owns its temporary directory. The review tests register temporary directories with the same unittest cleanup mechanism as the catalog tests. Each directory previously enclosed the remainder of its test. The shared TSV fixture produced byte-identical header and word rows for the four rule characters and the shared credit line. The scoring tests preserve the 250-observation sample and the 188- and 189-edition boundary cases. Reversing and duplicating those observations leaves the number of distinct editions and both threshold decisions unchanged.

The grant tests run both permission changes during the digest, before the profile write. The spy is disposed before any subsequent read. The analysis cases check removal of the prior profile. The publication cases also check that the authorized job remains complete. The worker test still waits on the same file latch and examines status, result and lease after each mutation. The historical retention replay isolated the grant case because the older worker also lacked the input checks. Claim withdrawal now checks that the same single job reactivates for either role.

Seven database cleanup actions use the same lexical boundaries as their former finally clauses. Each action is a closure, so the SQL builder is constructed on exit. Its async disposer awaits the query before control leaves the block, including on an assertion failure. As with the other disposers, a second failure preserves both errors. The profile reader now checks no-store before decoding every successful profile fixture. The shared artist job assertion still requires both the stale combined job and the single-role job at the stated status.

Two isolated runs of the 56 database tests compared the expanded cases before and after extracting these helpers. All 1,559 logged SQL statements matched in order. All 90 deletes and catalog updates had identical arguments. Argument differences in 167 other calls were confined to 111 timestamps and repeated references to 33 distinct pairs of generated identifiers. A one-to-one mapping preserved each identifier's references, including nested JSON fields. This comparison covers the fixture refactor only.

The corpus rate helper compares both numerator and denominator for each listed metric. It retains the previously checked components and additionally checks the previously unspecified components. Isolated runs before and after consolidating fixtures matched all 25 corpus inputs for validation, evaluation, scoring, staging and evidence and all 13 review inputs. The review checks retain the three masked-image and digest mutations, the missing view and the inconsistent served build. Each has its own subtest.
