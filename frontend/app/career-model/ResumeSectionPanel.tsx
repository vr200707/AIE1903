import type {ResumeSection} from "./models";

const sourceLink = "inline-flex w-fit items-center gap-1.5 rounded-full border border-[#efd8ae]/50 px-3 py-1 text-xs text-[#fff0d2] hover:bg-white/10 focus-visible:outline-white";

export default function ResumeSectionPanel({section, sourcePDF}: {section: ResumeSection; sourcePDF: string}) {
  return (
    <article data-resume-panel className="relative z-20 mx-6 mb-5 flex min-h-0 flex-col border-l border-[#f3d79d]/40 py-2 pl-5 font-serif lg:absolute lg:inset-y-12 lg:right-[5%] lg:mx-0 lg:mb-0 lg:w-[34%] lg:pl-6">
      <span aria-hidden="true" className="absolute -left-[5px] top-[13px] h-2.5 w-2.5 rounded-full bg-[#f5d99f] shadow-[0_0_15px_#f4d4a0]"/>
      <h2 aria-live="polite" className="mb-4 shrink-0 text-[clamp(1.75rem,2.8vw,3.25rem)] font-medium leading-[1.06] tracking-[-.027em] text-[#fff6e5]">
        {section.title}
      </h2>
      {section.summary && <p className="mb-4 text-sm text-[#f2e6d2]">{section.summary}</p>}
      {section.items.length > 0 ? (
        <div className="min-h-0 overflow-y-auto overscroll-contain pr-2">
          {section.items.map(item => (
            <details key={item.title} className="group border-b border-[#efd8ae]/20">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-3 py-3 text-[#fff6e5] hover:text-[#ffd790] focus-visible:outline-2 focus-visible:outline-[#f4d596] [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="block break-words text-base leading-snug">{item.title}</span>
                  {(item.summary || item.details.length > 1) &&
                    <span className="mt-1 block text-xs leading-relaxed text-[#ecd5af]">
                      {item.details.length > 1 ? `${item.details.length} entries` : item.summary}
                    </span>}
                </span>
                <span aria-hidden="true" className="shrink-0 text-[#ecd5af] group-open:hidden">+</span>
                <span aria-hidden="true" className="hidden shrink-0 text-[#ecd5af] group-open:inline">−</span>
              </summary>
              {item.details.map((entry, index) => (
                <div key={index} className="space-y-2 border-t border-[#efd8ae]/15 py-3 text-sm leading-relaxed text-[#f2e6d2]">
                  {entry.title && entry.title !== item.title && <p className="font-semibold">{entry.title}</p>}
                  {(entry.date || entry.organization) &&
                    <p className="font-medium text-[#ecd5af]">{[entry.date, entry.organization].filter(Boolean).join(" · ")}</p>}
                  {entry.paragraphs.map(text => <p key={text} className="break-words">{text}</p>)}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <a href={sourcePDF + (entry.sourcePage ? `#page=${entry.sourcePage}` : "")} target="_blank" rel="noreferrer" className={sourceLink}>
                      {entry.sourcePage ? `CV · Page ${entry.sourcePage}` : "Open CV"} <span aria-hidden="true">↗</span>
                    </a>
                    {entry.links.map(link => <a key={link.url} href={link.url} target="_blank" rel="noreferrer" className={sourceLink}>
                      {link.label} <span aria-hidden="true">↗</span>
                    </a>)}
                  </div>
                </div>
              ))}
            </details>
          ))}
        </div>
      ) : (
        <a href={sourcePDF} target="_blank" rel="noreferrer" className={sourceLink}>Open CV <span aria-hidden="true">↗</span></a>
      )}
    </article>
  );
}
