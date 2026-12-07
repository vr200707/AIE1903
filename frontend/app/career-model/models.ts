export type ResumeSection = {
  title: string;
  summary?: string;
  items: {
    title: string;
    summary: string;
    details: {
      title: string;
      date: string;
      organization: string;
      paragraphs: string[];
      sourcePage: number | null;
      links: {label: string; url: string}[];
    }[];
  }[];
};
