import type { PublicationMetadata } from "../../src/classification/evidence.ts";
import type { DocumentEvidence } from "../../src/document/types.ts";

export const metadata: PublicationMetadata = {
  publication: {
    id: 1,
    libraryID: 1,
    key: "PHASE5CX",
    title:
      "Disability and citizenship in Nazi and German exile propaganda, 1942–1945",
  },
  title:
    "Disability and citizenship in Nazi and German exile propaganda, 1942–1945",
  abstract:
    "This study examines disability, citizenship and propaganda in Germany during the Second World War, 1942–1945. It compares Nazi Period propaganda by the Wehrmacht with German exile propaganda. Disability and the political exclusion of disabled people structure the argument about citizenship, race and exile. Historical materialism is the study's analytical framework, used to explain the economic and political construction of disability. The Wehrmacht is analyzed as an institution producing propaganda, rather than merely mentioned as background.",
  itemType: "journalArticle",
  creators: ["author: Synthetic Researcher"],
  publicationDate: "2025",
  publicationPlace: "New York",
  publisher: "Synthetic Press",
  container: "Historical Research",
  language: "en",
};
export const document: DocumentEvidence = {
  source: "pdf",
  extractionMs: 0,
  incomplete: false,
  warnings: [],
  sections: [
    {
      id: "P1",
      kind: "body",
      location: "Synthetic introduction",
      text: "This study examines disability and citizenship in Nazi and German exile propaganda during 1942–1945. Germany and the Second World War are the principal geographical and historical frames. The argument compares propaganda that excluded disabled people from citizenship with competing German exile accounts of political belonging.",
    },
    {
      id: "P2",
      kind: "body",
      location: "Synthetic institutional analysis",
      text: "This chapter analyzes the Wehrmacht as an institution producing Nazi propaganda. The military organization shaped the representation of disabled people, linking race and citizenship to military and economic usefulness. The study's historical materialist framework explains how material conditions structured these categories.",
    },
  ],
};
export const anchors = [
  "chrono.1940s",
  "chrono.20th-century",
  "period.nazi-period",
  "event.second-world-war",
  "geo.germany",
  "actor.wehrmacht",
  "subject.disability",
  "subject.propaganda",
  "subject.exile",
  "concept.citizenship",
];
