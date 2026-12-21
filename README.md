# Operative notes from surgical video, checked against the frames

**Open the demo: https://rochan2003.github.io/surgical-note-demo/**

A click-through replay of a prototype I built: give it a laparoscopic cholecystectomy video and it finds the surgical
steps, writes the operative note with a vision-language model, and then checks the steps the note claims against the
video frames. A claim that no frame shows is struck from the note.

The page plays back real runs saved from my laptop (Apple M5, 16 GB). The models run locally, not on the page. It has
three held-out Cholec80 videos, each as recorded and with the clipping step cut out, which shows the check catching
a step the recording missed.

The full study and its code: https://github.com/Rochan2003/grounded-surgical-note-generation

## How it works

- **Step detector:** a LoViT-style temporal model on ResNet-50 features, trained on Cholec80 videos 1-32.
- **Writer:** Qwen2.5-VL-7B (4-bit), a general model that was never trained on surgery. It gets 32 frames and the steps.
- **Claims:** Llama 3.1 8B reads which steps the note says were done.
- **Frame check:** the detector's frame model scores the 32 frames the writer saw. A step claim stays only if some
  frame passes a cutoff picked on validation videos 33-40. Clipping and gallbladder packaging are checked.

## Data and credit

The video frames come from Cholec80 (CAMMA, University of Strasbourg), shared under CC BY-NC-SA 4.0, for
non-commercial use only.

A. P. Twinanda, S. Shehata, D. Mutter, J. Marescaux, M. de Mathelin and N. Padoy, "EndoNet: A Deep Architecture for
Recognition Tasks on Laparoscopic Videos", IEEE Transactions on Medical Imaging 36(1), 86-97, 2017.

Rochan Hanumanthu, Northeastern University
