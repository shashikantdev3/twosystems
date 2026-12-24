# Addendum, written after the scorer ran on the 18 development tasks and before any test task was scored

The deciding test, the label, the rules and the split are unchanged. Two second looks are added:
- Timing for both: calls left after the first alarm in flagged stuck runs, for the rules and for step counting at the matched N. A rule that is as precise but earlier is worth something.
- The rules with their "unsure" band counted as an alarm (0.60 instead of 0.80), on the main group. The shipped rules flagged only 5 of 90 development runs, so the deciding test will have a wide interval; this shows what the signals can do when they speak more often. It is not the shipped behaviour.
