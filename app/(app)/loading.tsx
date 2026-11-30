/**
 * Shown at once while a staff page loads (QA item 14): a quiet skeleton of a
 * page header, a toolbar and table rows, so navigation never looks frozen.
 * The shimmer stops under prefers-reduced-motion.
 */
export default function Loading() {
  return (
    <div className="skel-page" role="status" aria-live="polite" aria-label="Loading">
      <div className="skel skel-title" />
      <div className="skel skel-sub" />
      <div className="skel-bar">
        <div className="skel skel-chip" />
        <div className="skel skel-chip" />
        <div className="skel skel-chip" />
      </div>
      <div className="skel-table">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="skel skel-row" />
        ))}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  );
}
