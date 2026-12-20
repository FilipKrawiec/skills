# Delivering from a reference

For work that delivers something the owner approved by looking at it: a prototype branch, a mock, a design, or a picture shown in chat or in a review that the owner agreed to. Attach that picture to the issue the moment it is agreed, before writing any criterion. The reference is the requirement: where a written criterion and the reference disagree, the reference wins unless the owner said otherwise. Notes, chat and memory of it only check that nothing was missed, and a comparison with the old product says nothing about what the reference added.

## Inventory, before slicing

Build it from the reference itself:

- Read its whole diff against the default branch, every changed file and asset, so screens outside the headline area are included.
- Run it on the target device and capture every state of every screen it changed.
- Last, add any of the owner's asks that neither shows.

Write it under `### Inventory` in the epic, or in the issue when there is no epic. One numbered row per element or behaviour, small enough to be seen or tried alone: a horizontal slider is its own row beside the vertical one, and a set of icons lists each icon. Cover controls, gestures, looks (shape, material, colour, size, marks) and every place the element appears.

| # | Element or behaviour | Story | Evidence |
|---|---|---|---|

- Every row names the story that delivers it. When a story lands later, write its number in then.
- A row is dropped only on the owner's word, recorded in it with the date and a link. A story's non-goals never drop one.
- A part the reference faked (a value held in memory, a control that changes nothing) is a row like any other, with a story that makes it real.
- Where the epic has a design note, the Reviewer checks the inventory against the diff and captures, and a missing row means `changes`.

## Evidence, before closing

The bar is pixel parity. Each row needs three images: the reference, the delivered build and their pixel diff.

- Same device, size and state.
- Identical data: the same records, names and counts, and the same live values, such as a progress bar at the same point. Seed both from one throwaway fixture that never merges, and hold moving values and animations still so two captures of one build do not differ.
- Make the diff with an image comparison tool that counts differing pixels, never by eye. A row passes at zero.
- Mask only what neither build controls, such as the system clock, and name each mask.
- A reference drawn outside the product cannot reach zero. Show the build beside it with the same content (the same items, names, values and states, the lit and active ones included), and list every difference that remains, with its reason, for the owner to accept. Compare with the reference, never with the product as it was, and never with a screen whose content hides part of it.
- Any other differing region is fixed, or accepted by the owner and recorded in the row.
- A behaviour a still cannot show takes the same steps in both, captured and diffed at each step.

A passing test or a look-alike judged by eye is not evidence here. A story's PR shows its rows. Before closing, capture again from the default branch with all stories in it, since joined stories drift. A row without evidence keeps the epic or issue open.
