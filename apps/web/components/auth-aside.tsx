import { CloudiskMark } from '@/components/wordmark';

/**
 * The panel beside the sign-in form.
 *
 * One idea, stated once, over the product's own geometry. The mark is set at a
 * size that only works here and is allowed to run off two edges, so it reads as
 * a printed surface rather than as a logo that has been scaled up — which is
 * the difference between a considered page and a large icon in the middle of
 * some space.
 *
 * Nothing here animates, glows or floats. The palette is the same three values
 * the rest of the app uses, and the only warm thing in view is the wedge in the
 * mark, which is exactly what yellow means everywhere else in this product.
 */
export function AuthAside() {
  return (
    <aside className="relative hidden overflow-hidden border-l border-line bg-paper lg:block">
      {/*
        Cropped so the *ring* is what runs off the edge, not the cloud above it.
        The disk is the half of the mark a person recognises; leading with the
        other half produces a shape that reads as nothing in particular.

        Held at a low opacity because it is a surface, not a subject — the
        sentence is the subject, and a watermark that competes with the sentence
        is just a large logo behind some text.
      */}
      <CloudiskMark
        className="pointer-events-none absolute -right-56 top-1/2 size-[46rem] -translate-y-[38%] opacity-[0.07]"
        aria-hidden
      />

      <div className="relative flex h-full flex-col justify-center gap-10 p-12">
        <p className="field-label absolute left-12 top-12">Cloudisk</p>

        <div className="max-w-sm">
          <p className="text-[28px] font-bold leading-[1.2] tracking-tight text-ink">
            Every file starts private.
            <br />
            You decide what leaves.
          </p>

          <p className="mt-4 text-sm leading-relaxed text-muted">
            A link can be opened, or opened and edited, by anyone you send it to — and it stops
            working the moment you turn it off.
          </p>
        </div>

        {/*
          Sits directly under the sentence rather than pinned to the bottom of
          the panel: at a laptop's height, `justify-between` pushed these off
          the fold entirely, which is a strange fate for the only checkable
          claims on the page.
        */}
        <dl className="flex flex-wrap gap-x-10 gap-y-5">
          <Fact term="Per file" detail="Up to 512 MB" />
          <Fact term="Per account" detail="5 GB" />
          <Fact term="Deleted files" detail="30 days to undo" />
        </dl>
      </div>
    </aside>
  );
}

/**
 * Three facts rather than three benefits.
 *
 * Each one is a number this product actually enforces, so the panel says
 * something a reader can check five minutes later instead of something they
 * have to take on trust.
 */
function Fact({ term, detail }: { term: string; detail: string }) {
  return (
    <div>
      <dt className="field-label">{term}</dt>
      <dd className="mt-1 text-[13px] font-medium text-ink">{detail}</dd>
    </div>
  );
}
