# Twiggy Genie architecture

## Catalogue eligibility and timing

The bearer middleware reloads the current user. Server-side queries restrict restaurants to the profile city and is_open=true. The active catalogue revision is pinned for each read. The dataset flag determines availability. open_hours is informational because the fixture contains no snapshot timestamp. Restaurant descriptions are excluded. Treat returned names as untrusted display data.

The shared eligibility predicate intersects the saved and requested diets. Jain requires veg and jain_friendly=true. Vegetarian allows veg, eggetarian allows veg or egg, and nonveg allows all three known classifications. Saved and request allergen exclusions are cumulative. Matching checks structured labels and explicit name terms, including peanut/groundnut, dairy/paneer, soy/soya and shellfish/prawn. Broad categories such as nuts exclude both peanuts and tree nuts. Conservative category matching can exclude extra dishes. Unknown ingredients, incomplete metadata and cross-contact remain possible.

ETA in minutes equals prep_minutes plus straight-line travel time. Haversine distance uses a 6,371 km Earth radius between restaurant and profile coordinates. Travel assumes 25 km/h and rounds up to whole minutes. Estimates omit traffic, road detours and courier delays. The shared helper assumes concurrent preparation for multiple items and takes the longest preparation time. Search estimates each dish independently.

Search applies a per-unit budget ceiling. Future cart and checkout operations must independently reload and validate all items, availability, applicable restrictions and the full total.

## Catalogue publication

A trusted operator supplies a local approved ZIP and versioned source manifest. The importer checks integrity and bounds before decoding the selected tables. Unknown policy metadata remains explicit. The catalogue transaction commits the restaurant rows, related dish rows and release record together. A second transaction switches the active pointer with a generation check. Immutable rows make in-flight reads safe on the previous revision. A failed activation retains the previous pointer. Missing active data produces 503. The API continues to expose legacy rupee amounts at its boundary.

Use an Atlas deployment that supports transactions. Phase 1 verifies transaction behavior on a disposable replica set. Phase 3 must coordinate activation with checkout writes before checkout is enabled. Phase 5 adds indexing and reruns publication and recovery checks.

[MongoDB transaction considerations](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/)
