# Auto-classifier: local photo grouping

Research note, 2026-12-22. All three stages are now built. The rest of this note is the research as written beforehand.

## As built

The code is in `Auto.tsx` (view), `suggest.ts` (grouping), `analysis.ts` (background job and storage) and `helpers/` (Apple Vision and faces).

Scored on the same album with every stack broken up first:

| Kind | Suggestions | Mostly match one hand-made stack |
| --- | --- | --- |
| Moments | 45 | 32 |
| Themes | 44 | 27 |
| People | 10 | 8 |
| Places | 11 | 4 |
| **All** | **110** | **71 (65%)** |

19 of the first 20 suggestions match, and 41 of the 63 hand-made stacks are at least half recovered. The same caution applies: this is the album the settings were tuned on.

Recomputing takes about 0.2 seconds for 260 photos. In a synthetic test, 3,000 photos with 6,000 faces took about 12 seconds.

Differences from the plan below:

- Places have no names, because no offline place database was added.
- "Not this person" removes one face at a time.
- Near-duplicates are included like any other photo. Leaving them out automatically was tried and removed, because the quality score is too weak to choose between them.

## Recommendation

Use a small pipeline, with the LLM as one part of it:

| Job | Tool | Why |
| --- | --- | --- |
| Object, activity and setting labels | `gemma4:e4b` through Ollama | About 1,950 photos/hour measured here, with valid JSON on all 260 photos |
| Face recognition | InsightFace `buffalo_l`, then average-link clustering | Beat AuraFace on this album. A captioning LLM can count people, but doesn't give a reliable identity to group by |
| Visual similarity | Apple Vision feature prints | About 3 ms per photo, already in macOS |
| Location | EXIF GPS | Present on 95% of the test album |
| Forming the groups | Ordinary clustering code | Asking an LLM to do the grouping in one go worked badly |

1,000 photos should take **roughly 35 minutes**, nearly all of it the LLM pass. The face step takes about a minute.

Expect useful suggestions, not a finished sort. In the best test, about 70% of suggested stacks (44 of 63) mostly matched a stack made by hand. That suits a view where you accept or ignore each suggestion.

## How this was tested

- **Machine:** M5 Pro, 48 GB, macOS 26.6.2, Ollama 0.40.21.
- **Album:** an existing Folio project with 495 photos. 235 are in the trash. The other 260 include 63 hand-made stacks of two or more photos, which served as the answer key.
- **Images:** 1024 px JPEG copies. Everything ran locally, and the album was not modified.
- Each LLM was timed alone, after a warm-up photo.

This is one album, and the clustering thresholds were picked on the same photos they were scored on. Treat the quality numbers as optimistic and the comparisons between methods as rough.

## What the hand-made stacks look like

Stacks in this album are mostly **themes, not moments**:

- The median stack spans about 4 days. A quarter span more than 65 days.
- 21 of 63 include photos taken more than 1 km apart.

So splitting the timeline at gaps can't find most of them. The view needs two kinds of suggestion: *moments* (same time and place) and *themes* (same activity, people or kind of place, at any date).

## Labels: which model

Each model got the same photos and returned a caption, setting, activity, objects, people count and a screenshot/document flag. The 1,000/hour goal allows 3.6 seconds per photo.

| Model | Seconds/photo | Photos/hour | Meets goal |
| --- | --- | --- | --- |
| **`gemma4:e4b`** (260 photos) | 1.85 | 1,947 | Yes |
| `gemma4:12b` (12 photos) | 4.14 | 869 | No |
| `qwen3.5:9b` (12 photos) | 4.70 | 767 | No |
| `d3:2b`, 1 question (10 photos) | 0.80 | 4,501 | Yes |
| `d3:2b`, 8 questions (10 photos) | 6.20 | 581 | No |
| `d3:4b`, 1 question (10 photos) | 1.52 | 2,366 | Yes |
| `d3:4b`, 8 questions (10 photos) | 10.06 | 358 | No |

Label accuracy was not checked by eye, so this table compares speed only.

- **d3 is a decision model.** It picks from fixed options and returns probabilities instead of text ([Ollama docs](https://docs.ollama.com/capabilities/decision)). Cost grows with each question, so it suits one targeted question, such as "is this a screenshot?", more than general labelling.
- **Prompt detail:** list every JSON key and the allowed values in the prompt, and turn thinking off. With only a JSON schema and a looser prompt, `gemma4:e4b` ran into the 300-token limit and returned invalid JSON on all 30 photos.
- **Ollama or mlx_lm:** use Ollama. It already runs these models on its MLX backend, handles images, and is plain HTTP from Bun. `mlx_lm` is aimed at text models, so images would need a separate package such as `mlx-vlm`.
- `qwen4` (35 GB) was not tested. It would leave little memory for anything else.
- Apple's built-in image classifier is fast (about 7 ms) but its labels are generic ("people", "structure"), and 184 of 495 photos got none at the confidence cutoff used.

## Faces: buffalo_l

`buffalo_l` is the better choice, tested against AuraFace below. It is InsightFace's default pack and includes both a face detector and an ArcFace recognition model ([model zoo](https://github.com/deepinsight/insightface/blob/master/model_zoo/README.md)). Each face becomes a vector, and nearby vectors are probably the same person.

| Option | For | Against |
| --- | --- | --- |
| **`buffalo_l`** (289 MB download) | 91.25 on InsightFace's mixed benchmark | Weights are for non-commercial research only |
| `buffalo_s` | Smaller | 71.87 on the same benchmark |
| [AuraFace](https://huggingface.co/fal/AuraFace-v1) | Apache-2.0 | Less accurate on this album (see below) |
| Apple Vision | Already installed | Finds faces, but has no public API for identifying them |

Apple Vision found 834 faces in 389 of the 495 photos, so there is plenty to group. About half are under 112 px wide in the 1024 px copies, which is the usual ArcFace input size. Crop faces from the originals.

### buffalo_l against AuraFace

Both were run on the original files of all 495 photos, including trashed ones, using Core ML. They ship the identical face detector, so only the recognition model differs. Each found 1,057 faces. The 992 that were at least 60 px wide and confidently detected were compared.

The album has no names attached, so two stand-ins were used:

- **Different people:** two faces in the same photo (1,350 pairs).
- **Same person:** photos taken within 20 seconds of each other with one face each (only 23 pairs, so these percentages are rough).

| | `buffalo_l` | AuraFace |
| --- | --- | --- |
| Recognition time per face | 2.3 ms | 3.2 ms |
| Same-person pairs matched, allowing 1% false matches | **96%** | 78% |
| Same-person pairs matched, allowing 0.1% false matches | **87%** | 70% |
| People groups of 3+ faces (similarity 0.40) | 31 | 34 |
| Faces placed in those groups | **756 (76%)** | 683 (69%) |
| Same-photo clashes in those groups | 2 | 0 |
| Pairs of groups that may be one person | **15** | 33 |

A clash is two faces from one photo landing in the same group, which is a certain mistake. "May be one person" means two groups look alike and never appear in the same photo.

- **The main people come out well.** With `buffalo_l`, the four largest groups hold 640 faces. The next largest has 10.
- **Clustering method matters more than the model.** DBSCAN chains look-alikes together: with `buffalo_l` it put 472 faces in one group, with 121 clashes, at the same 0.40 threshold. It only became clean at 0.50. Average-link clustering avoided this, so use it instead of copying Immich's DBSCAN approach.
- **Starting threshold:** 0.40 similarity, or 0.45 for no clashes and slightly fewer grouped faces (722).
- **Drift over the year is modest.** In the main groups, typical similarity fell by 0.04 to 0.10 between photos under 30 days apart and those over 180 days apart. Whether children split more than adults still needs someone who knows the family to check.
- **Core ML is worth having.** On CPU, `buffalo_l` took 27 ms per face instead of 2.4 ms.

These checks can't see two people merged if they never share a photo.

Things to plan for:

- **License.** The non-commercial research terms matter if Folio is ever distributed or sold. AuraFace uses the same kind of model files, so switching later should be easy, though everyone would need re-scanning.
- **Children.** Match scores for children drop with age gaps as short as [6 months](https://arxiv.org/pdf/2204.01760.pdf). One child may split into several groups across a long album.
- **Uneven accuracy.** `buffalo_l` scores 94.70 on InsightFace's Caucasian test set and 74.96 on its East Asian one.
- **Strangers and backs of heads.** Leave unmatched faces unnamed instead of forcing them into a group.

For grouping, use average-link clustering and require at least three faces before suggesting a person, as [Immich](https://github.com/immich-app/immich/blob/main/docs/docs/features/facial-recognition.md) does. Start strict: Immich's docs point out that split people can be merged later, but wrongly merged people are hard to untangle. The UI needs **name**, **merge** and **not this person**.

Run it as a small Python helper through `uv`. InsightFace picks Core ML automatically and turns off ONNX Runtime's telemetry. `onnxruntime-node` might avoid Python, but I found no confirmation that it works under Bun, and face alignment would have to be rewritten.

## Forming stacks

| Method | Suggestions | Mostly match one hand-made stack | Pair precision | Pair recall |
| --- | --- | --- | --- | --- |
| Split at 60-minute gaps | 49 | 35 (71%) | 0.59 | 0.21 |
| Visual + time | 70 | 42 (60%) | 0.51 | 0.27 |
| Caption text + time | 71 | 35 (49%) | 0.39 | 0.30 |
| **Visual + caption + time** | 63 | **44 (70%)** | **0.66** | 0.27 |
| `gemma4:e4b` groups all captions | 8 | 0 | 0.03 | 0.26 |
| `gemma4:12b` groups all captions | 7 | 1 | 0.02 | 0.44 |

"Mostly match" means at least two thirds of the suggestion came from one hand-made stack. Pair precision is how often two photos grouped together also shared a hand-made stack. Pair recall is how many hand-made pairings were found.

- **Combining signals helps.** It gave the most good suggestions, though the simple time split is close and costs nothing.
- **Low recall is expected.** There are many reasonable ways to sort an album. Offering overlapping suggestions should recover more than any single sort.
- **One-shot LLM grouping fails.** It made a few vague buckets of up to 80 photos. Use the LLM to *name* small groups that already exist.

Suggested generators, all feeding one ranked list:

1. **Moments:** close in time and GPS, split further by visual similarity.
2. **Themes:** similar captions and visuals, with only a weak penalty for distance in time.
3. **People:** the same person or pair, narrowed by activity or period. "Every photo of one child" is too big to be a page.
4. **Places:** repeat visits to the same GPS area. Turning coordinates into names needs an offline place database, since online lookup would send out your locations.

Aim for 2–9 photos per suggestion and split anything larger. Near-duplicates should be collapsed so a burst doesn't fill a page.

## The "Auto classified" view

"Unstacked" already has a natural meaning in Folio: a page holding exactly one un-trashed photo.

1. The view lists suggestions as cards with thumbnails, a proposed title and a reason ("same afternoon", "beach, 3 trips").
2. Filters: Moments, Themes, People, Places.
3. Click photos to drop them from a card, then **Make stack**.
4. The photos become a normal stack, and leave every other suggestion. Suggestions left with fewer than two photos disappear.
5. **Dismiss** hides a suggestion for good. Undoing a stack returns its photos to the pool.

The same photo can appear in several suggestions until it is used.

### Fitting it into the code

- **Making a stack:** `move()` in `model.ts` already combines photos into a new page and handles spreads. Call it and set the page name inside one `edit()`, so a single undo reverses both. Pass a position near the earliest photo, because the default is the end of the book.
- **Protect existing work:** single-photo pages can have text or layout edits, which combining discards. Reuse the Organizer's existing warning.
- **Storage:** keep results in `.photobook/analysis/`, outside `project.json`. That file is rewritten on every save and copied into snapshots. Key each result by file path, modified time, model and prompt version, so rescans only process new photos.
- **Suggestions are computed, not saved.** Save only dismissals, person names and merges. Those are your work, so unlike the rest they should be backed up.
- **Server:** add a background job with start, progress and cancel. Don't run it inside `serial()`, which would block saving. Write each result as it finishes so a run can resume.
- **Privacy:** call Ollama only on localhost, and avoid its `:cloud` models. Face vectors are sensitive, so offer a "delete face data" button and mention them wherever the folder might be shared.

## Time for 1,000 photos

| Step | Estimate | Basis |
| --- | --- | --- |
| 1024 px copies | 20 s | Measured on 495 photos |
| Apple Vision: faces, labels, feature prints | 25 s | Measured on 495 photos |
| `gemma4:e4b` labels | 31 min | Measured on 260 photos |
| `buffalo_l` faces, from originals | 75 s, mostly decoding images | Measured on 495 photos |
| Clustering | Seconds | Measured on 260 photos |

Skipping trashed photos would have cut this album's LLM time nearly in half.

## Build order

1. **Moments only.** Time, GPS and visual similarity, plus the new view. No LLM and under a minute of processing. This tests whether the browsing flow is worth having.
2. **LLM labels.** Adds themes and proposed titles.
3. **Faces.** Adds People, with naming and merging.

The face step is fast and works well, so it could reasonably move ahead of the LLM labels.

## Photo quality

Added 2026-12-26. The goal is to sort a stack by quality and to list likely rejects for quick review.

**Use TOPIQ plus direct pixel measurements, not an LLM.** TOPIQ is a pair of small models trained on people's ratings of photos: one for technical quality (`topiq_nr-spaq`, phone photos) and one for overall appeal (`topiq_iaa_res50`).

### How it was tested

The trash can't serve as an answer key. Trashed and kept photos score about the same on every measure (0.43 to 0.51, where 0.5 is a coin flip), so other reasons must have decided it. Instead, copies of ordinary photos were damaged in known ways. Each number is how often an undamaged photo scores above a damaged one. 0.5 is a coin flip and 1.0 is perfect.

| Damage | Pixel measurement | TOPIQ technical | TOPIQ appeal | EvoQuality | Apple Vision score |
| --- | --- | --- | --- | --- | --- |
| Mild blur | 1.00 | 0.99 | 0.98 | 0.83 | 0.64 |
| Strong blur | 1.00 | 1.00 | 1.00 | 1.00 | 0.84 |
| Camera shake | 1.00 | 1.00 | 1.00 | 1.00 | 0.93 |
| Too dark | 1.00 | 1.00 | 0.99 | 1.00 | 0.90 |
| Too bright | 1.00 | 0.92 | 0.95 | 1.00 | 0.76 |
| Only the face blurred | 13 of 14 caught | 0.67 | 0.44 | 0.97 | not computed |
| Face cut off at the edge | none | 0.57 | 0.83 | 0.86 | not computed |
| Tilted 12° | none | 0.66 | 0.61 | 0.75 | not computed |
| **Seconds per photo** | about 0.03 | 0.09 | 0.04 | 1.7 | about 0.01 |

Sample sizes differ: 60 photos for pixels and Apple, 30 for TOPIQ, 10 for EvoQuality, and 5 to 14 for the last three rows. Treat those last rows as rough. The tilt numbers overstate tilt detection, because cropping alone lowered some scores.

- **EvoQuality** ([GGUF](https://huggingface.co/Doradus-AI/EvoQuality-IQA-GGUF), 6.8 GB, Apache 2.0) is an LLM trained to score image quality, and it runs in Ollama. It is the best at faces, but about 13 times slower than TOPIQ. Averaging its probabilities for 1 to 5 gives a much finer score than its single-digit answer.
- **`gemma4:e4b`** is a poor general grader. It gave every undamaged photo an overall 4 out of 5. Yes/no questions work better: it caught 12 of 14 blurred faces and 7 of 14 cut-off faces with no false alarms, but only 1 of 14 tilted photos.
- **OneAlign** (16.4 GB, 2024) was not tested.

### As built

- The rules are in `quality.ts` and the models run in `helpers/grade.py`. Raw values are saved, so rules can change without a rescan.
- The score is half technical and half appeal, minus 20 for a detected problem.
- On the 260 live photos, grading took 34 seconds after start-up and flagged 20. As a separate check, EvoQuality rated 13 of those 20 at 3 or below, against 1 of 20 unflagged photos.
- 18 of the 20 were in hand-made stacks. Nothing starts marked for trash, because the score is only a rough hint.

### Limits

- Sharpness is measured on 1024 px copies, so slight blur that only shows in large prints is missed.
- Night photos are flagged as too dark.
- Closed eyes, tilt and awkward expressions are not detected.
- Nobody has compared the scores with their own preferences yet. The damage tests show that it finds defects, not that it picks the shot you would.
- TOPIQ's license is non-commercial, like `buffalo_l`.

## Open questions

- Are the labels accurate enough? Check about 50 by hand before relying on them.
- Would a stronger image model such as SigLIP 2 or MobileCLIP2 beat Apple's feature prints for themes? Both need downloads.
- Do the face groups match the real people, and does any child get split? This needs a look by eye.
- Do these thresholds hold on a second album, especially one covering several years?
- Is Folio staying personal? If not, licensing favors AuraFace despite its lower accuracy.
