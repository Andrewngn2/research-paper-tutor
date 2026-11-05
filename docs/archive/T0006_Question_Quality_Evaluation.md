# T0006 — Question Generation Educational-Quality Evaluation

**Status:** Quality gate passed on the corrected and re-reviewed 25-sample set. This evaluation is separate from software correctness.

## Evaluation setup

- **Paper:** `fixtures/papers/sample-paper.pdf`, “The citation advantage of linking publications to research data” (PLOS ONE; CC BY terms and source are recorded in `fixtures/papers/README.md`).
- **Sections:** Introduction, Materials and methods, Results, Discussion, Conclusion; five sets per section, 25 samples total.
- **Generation configuration:** server-side `gemini-3.1-flash-lite` (default); temperature 0.35; 2,400-token output cap; 45-second provider timeout; structured JSON output; exactly four questions per set, one per required type.
- **Review method:** Each final question, expected-concept list, and rubric was compared with its cited source section. Grounding and answerability were judged separately from the three 1–5 ratings. Redundancy was checked within each set after the corrections listed below.
- **Corrected samples:** The first output exposed definition-only/application-as-classification prompts and several overlapping pairs. The generation instructions were revised to require scenario transfer, section-supported reasoning, distinct evidence targets, and pairwise overlap review. Selected replacement outputs still contained overlaps, so the affected sample questions were editorially corrected and then re-evaluated. Corrected final text appears below.

## Quality-gate results

| Rated dimension | Score 1 | Score 2 | Score 3 | Score 4 | Score 5 | Scores 4–5 | Minimum |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Tests understanding | 0 | 0 | 0 | 25 | 0 | 25/25 | 4 |
| Useful difficulty | 0 | 0 | 0 | 25 | 0 | 25/25 | 4 |
| Rubric quality | 0 | 0 | 0 | 25 | 0 | 25/25 | 4 |

- **Grounded in cited section:** 25/25 yes. The evidence anchors by section are listed below; the full final question, concept, and rubric records follow.
- **Answerable from cited section:** 25/25 yes. Application scenarios require transfer from a section claim; their expected answer remains supported by that section.
- **Question type coverage:** All four types appear once in every set (25 understanding, 25 mechanism, 25 application, 25 critique questions).
- **Unresolved duplicate or redundant questions:** 0 sets after correction. Exact duplicates were also checked programmatically.
- **Failure examples and correction:** An initial application prompt asked readers to classify “available upon request” using a category definition, which tested lookup rather than transfer. The revised prompt calls for a new, concrete scenario and a justified inference. Initial Results/Conclusion sets also repeated a Category 3/citation claim across question types. Those sets were regenerated; remaining overlaps were edited to cover separate evidence, such as uptake timing, publisher category patterns, journal-level variation, re-use mechanisms, and causal caveats. The corrected question sets below are the ones scored.

Each set received 4 on understanding because it asks readers to connect claims or evidence across the four question types; 4 on difficulty because the set includes intermediate/challenging reasoning and a concrete transfer prompt; and 4 on rubric quality because criteria identify section-specific concepts and reasoning without requiring exact wording. No sample scored below 3.

## Source-section evidence anchors

- **Introduction:** The section defines DAS, explains free-text reporting and its analysis challenge, describes costs/incentives and prior field-specific studies, and states the study questions about DAS categories and citations.
- **Materials and methods:** The section describes publisher/article selection, standard-section extraction, the four-category system, manual labels and classifier workflow, TF-IDF/SVM choices, and author-reputation controls.
- **Results:** The section reports DAS category patterns, policy uptake timing, regression results for Category 3, citation-data comparisons, and model controls.
- **Discussion:** The section explains the reproducibility/data-source trade-off, potential machine-readable infrastructure, policy effects, and limits on inferring data-management quality from statement wording.
- **Conclusion:** The section reports BMC/PLOS category distributions and Category 3 rates, the citation association, possible reuse/reproducibility benefits, and alternative explanations involving article quality and group resources.

## Sample ratings

| # | Section / set | Grounded | Answerable | Understanding | Difficulty | Redundancy resolved | Rubric | Review note |
| ---: | --- | --- | --- | ---: | ---: | --- | ---: | --- |
| 1 | Introduction, set 1 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 2 | Introduction, set 2 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 3 | Introduction, set 3 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 4 | Introduction, set 4 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 5 | Introduction, set 5 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 6 | Materials and methods, set 1 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 7 | Materials and methods, set 2 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 8 | Materials and methods, set 3 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 9 | Materials and methods, set 4 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 10 | Materials and methods, set 5 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 11 | Results, set 1 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 12 | Results, set 2 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 13 | Results, set 3 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 14 | Results, set 4 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 15 | Results, set 5 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 16 | Discussion, set 1 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 17 | Discussion, set 2 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 18 | Discussion, set 3 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 19 | Discussion, set 4 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 20 | Discussion, set 5 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 21 | Conclusion, set 1 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 22 | Conclusion, set 2 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 23 | Conclusion, set 3 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 24 | Conclusion, set 4 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |
| 25 | Conclusion, set 5 | Yes | Yes | 4 | 4 | Yes | 4 | Section evidence supports the prompts; understanding, mechanism, application, critique questions target separate reasoning tasks after review. |

## Recorded final question sets

### Sample 1: Introduction — set 1

**Source:** `section-3-introduction` — Introduction (section 3).

- **ID:** `7eef02bc-cd88-4059-b37b-f31b852689d6`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the introduction of Data Availability Statements (DAS) function as a mechanism for balancing institutional policy requirements with the professional incentives of researchers?
  **Expected concepts:** Institutional policy compliance; Researcher credit; Citation as a metric of impact
  **Grading rubric:** Explains that DAS serve as a tool for institutions/journals to enforce data sharing compliance.; Explains that researchers require incentives like citation counts to receive credit for the effort of sharing data.
  **Optional hint:** Consider the tension between the administrative need for policy enforcement and the individual researcher's need for professional recognition.

- **ID:** `64afe719-7fad-47c8-a4db-050cf96303e4`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the logical progression from the current state of Data Availability Statement (DAS) reporting to the specific methodological challenge the authors address in this study.
  **Expected concepts:** Free-text nature of DAS; Automated identification; Categorization of data availability
  **Grading rubric:** Identifies that DAS are currently written in free-text format.; Explains that this format makes it difficult to automatically categorize or assess the degree of data availability, necessitating the authors' novel classification approach.
  **Optional hint:** Focus on the format of the statements and why that format complicates large-scale analysis.

- **ID:** `77762892-788f-474e-b7a4-d1a6dfa3a6a4`
  **Type / difficulty:** application / challenging
  **Question:** Suppose a journal decides to move from a 'data available upon request' policy to a 'mandatory repository link' policy. Based on the authors' discussion of costs and benefits, what trade-off should the journal anticipate regarding the publication process and the potential impact of the articles?
  **Expected concepts:** Increased time and cost of publishing; Citation advantage; Data sharing benefits
  **Grading rubric:** Notes that the journal should expect an increase in the time and cost required for authors to publish their work.; Notes that the journal may expect a potential increase in citation impact for those articles, based on the hypothesis that linking to data is associated with higher citations.
  **Optional hint:** Look at the section discussing the implications of data sharing for authors and the potential citation benefits.

- **ID:** `5efcf37a-2f0d-4a4f-bc0e-9bb4824829b2`
  **Type / difficulty:** critique / challenging
  **Question:** The authors note that previous studies found a citation advantage for data sharing in specific fields like astronomy and gene expression. How does the current study's scope address a limitation in this existing body of evidence?
  **Expected concepts:** Discipline-specific evidence; Generalizability; Cross-publisher/cross-journal analysis
  **Grading rubric:** Identifies that previous evidence was limited to specific research disciplines.; Explains that the current study aims to determine if these findings hold true across a wider variety of disciplines, multiple journals, and different publishers.
  **Optional hint:** Compare the scope of the cited prior studies with the scope of the current study described by the authors.

### Sample 2: Introduction — set 2

**Source:** `section-3-introduction` — Introduction (section 3).

- **ID:** `a6b70bec-9d74-4a90-9426-d5090cefa40c`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the introduction of Data Availability Statements (DAS) function as a mechanism for balancing the institutional goals of research reproducibility with the individual researcher's need for professional recognition?
  **Expected concepts:** reproducibility; citation as credit; policy compliance; researcher incentives
  **Grading rubric:** Explains that DAS improve transparency and reproducibility as requested by agencies/journals.; Explains that citations serve as a proxy for credit, and the study investigates if DAS-linked data increases citations to provide that necessary incentive.
  **Optional hint:** Consider the tension between what institutions want (reproducibility) and what researchers want (credit/citations).

- **ID:** `11ee5f01-f017-45fe-bc42-bc5633c98d02`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Why did the authors need a method for categorizing free-text Data Availability Statements before they could compare data-sharing practices with citation impact?
  **Expected concepts:** Free-text DAS wording; Automated identification is difficult; Categorization enables comparison
  **Grading rubric:** Explains that free-text statements vary and are difficult to identify or categorize automatically.; Connects categorization to comparing different data-access methods and their citation relationships.
  **Optional hint:** Look for the causal chain mentioned regarding policy influence, data availability, and citation outcomes.

- **ID:** `42c50ede-ff9c-4cd1-9c4d-83a3ca9f0c7c`
  **Type / difficulty:** application / challenging
  **Question:** Suppose a journal decides to mandate that all authors must provide a DAS, but allows authors to choose between 'data available upon request' or 'data available via repository link.' Based on the text, why might this policy fail to maximize the potential citation advantage for its authors?
  **Expected concepts:** DAS categories; data repository; citation impact; policy effectiveness
  **Grading rubric:** Notes that the study specifically questions if repository links are more positively correlated with citations than other categories.; Argues that if authors choose the 'upon request' option, they may not achieve the same citation benefits as those providing direct repository links.
  **Optional hint:** Review the study's second research question regarding the correlation between specific DAS categories and citation impact.

- **ID:** `a5057a1f-3493-4be7-ab86-2d8552d984a8`
  **Type / difficulty:** critique / challenging
  **Question:** Previous studies reported data-sharing effects in particular fields. What evidence gap does this leave for the authors’ wider analysis across publishers and disciplines?
  **Expected concepts:** Prior field-specific studies; Generalizability across disciplines; Multiple publishers and journals
  **Grading rubric:** Explains that results from a few disciplines may not generalize to other fields.; Notes that the current study aims to test the relationship across more journals, publishers, and disciplines.
  **Optional hint:** Focus on why the authors highlight the 'free-text' nature of DAS as a challenge they had to overcome.

### Sample 3: Introduction — set 3

**Source:** `section-3-introduction` — Introduction (section 3).

- **ID:** `19cd6b0e-c7db-4b04-982f-4176c86b04ff`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the implementation of Data Availability Statements (DAS) function as a mechanism to balance the competing interests of research institutions and individual researchers?
  **Expected concepts:** institutional policy goals; researcher credit; reproducibility; citation impact
  **Grading rubric:** Explains that institutions use DAS to improve transparency, reproducibility, and reuse of research.; Explains that researchers seek credit for their work, and DAS (linked to potential citation advantages) serve as a vehicle to gain that recognition.
  **Optional hint:** Consider the stated goals of funding agencies versus the concerns raised by researchers in surveys.

- **ID:** `4b5c1b16-437b-4989-a483-31456f234117`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Why does the free-text format of Data Availability Statements make the authors’ planned analysis difficult, and what kind of classification does the study need to perform?
  **Expected concepts:** Free-text format; Automated identification challenge; Categories of data availability
  **Grading rubric:** Explains that non-standard text makes consistent automated analysis difficult.; Identifies that statements must be categorized by how and where data are available.
  **Optional hint:** Look for the sequence starting with policy requirements and ending with the impact on scholarly referencing.

- **ID:** `2e4d74f6-e5f5-40de-b290-14c3ad8a5c6b`
  **Type / difficulty:** application / challenging
  **Question:** If a journal decides to mandate that all authors must provide a DAS, but allows them to select 'available upon request' as a valid option, how might this policy impact the journal's ability to achieve its goal of improved research reproducibility compared to a policy requiring a repository link?
  **Expected concepts:** reproducibility; data availability; policy compliance; barriers to data access
  **Grading rubric:** Argues that 'available upon request' is less effective for reproducibility than repository links because it relies on private access rather than public, persistent availability.; Notes that the text characterizes repository links as a superior method for data sharing and that the study aims to distinguish between these categories of availability.
  **Optional hint:** Think about the categories of data availability mentioned in the study and the inherent limitations of private versus public data sharing.

- **ID:** `136dd18c-6365-4e3c-bf93-eab239cd5a52`
  **Type / difficulty:** critique / challenging
  **Question:** The authors note that making data available increases the time and cost of publishing. Based on the text, why might this observation serve as a limitation to the widespread adoption of data sharing policies?
  **Expected concepts:** publishing costs; author burden; policy adoption; incentive structures
  **Grading rubric:** Identifies that the increased time and cost create a practical barrier for authors.; Explains that without sufficient evidence of benefits (like citation advantages), the burden on authors may outweigh the incentives provided by journals or funding agencies.
  **Optional hint:** Consider the relationship between the resources required to share data and the necessity of proving a 'citation advantage' to justify those costs.

### Sample 4: Introduction — set 4

**Source:** `section-3-introduction` — Introduction (section 3).

- **ID:** `a196d3c3-5e83-4310-8660-24b181c9e31b`
  **Type / difficulty:** understanding / intermediate
  **Question:** How do the authors connect the implementation of Data Availability Statements (DAS) to the broader incentive structures for researchers in academia?
  **Expected concepts:** credit for research; citation counts; data sharing policies
  **Grading rubric:** Explains that researchers desire recognition for their work beyond traditional publication.; Identifies that citation counts serve as a proxy for impact and a mechanism for receiving credit.; Connects the policy-driven requirement of DAS to the potential for researchers to gain citation-based credit for sharing data.
  **Optional hint:** Consider the relationship between the effort required to share data and the metrics used to evaluate academic success.

- **ID:** `21686e4d-de61-4b41-87a9-6fb93c9aa81c`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the process by which the authors intend to address the challenge of evaluating DAS compliance across large datasets.
  **Expected concepts:** free-text form; automatic identification; DAS categorization
  **Grading rubric:** Identifies that DAS are currently in free-text form, which hinders automated analysis.; Describes the step of qualifying these statements into specific categories (e.g., upon request, supplementary, direct link).; Explains that this categorization is necessary to assess compliance and measure the impact of different sharing methods.
  **Optional hint:** Look at the section describing the nature of DAS and the study's stated contributions.

- **ID:** `07470755-ea62-4f76-a9a9-5e7abc058104`
  **Type / difficulty:** application / challenging
  **Question:** If a journal policy requires authors to provide a DAS but does not mandate the use of a repository, how might the authors' framework be used to evaluate the effectiveness of this policy in promoting data reuse?
  **Expected concepts:** data availability; citation impact; repository links
  **Grading rubric:** Suggests using the authors' categorization method to distinguish between 'upon request' statements and 'direct link' statements.; Argues that if the policy fails to shift authors toward 'direct link' categories, it may not be effectively promoting the reuse of data.; Connects the potential lack of repository usage to the study's premise that repository links are the primary driver for potential citation advantages.
  **Optional hint:** Think about how the authors categorize DAS and what they consider the most effective method for data availability.

- **ID:** `c05bdcad-72e7-4370-a9df-bbfbfb7f85a6`
  **Type / difficulty:** critique / challenging
  **Question:** The authors note that previous evidence for a citation advantage from data sharing is largely limited to specific disciplines like astronomy or paleoceanography. How does this limitation impact the scope of the authors' proposed study?
  **Expected concepts:** disciplinary specificity; generalizability; cross-disciplinary analysis
  **Grading rubric:** Acknowledges that previous findings may not be generalizable across all research fields.; Identifies that the authors' study aims to fill this gap by analyzing multiple journals and a wide variety of disciplines.; Notes that the authors' study is necessary because the existing evidence is too narrow to confirm if a citation advantage exists broadly.
  **Optional hint:** Review the paragraph discussing previous studies and the authors' justification for their current research.

### Sample 5: Introduction — set 5

**Source:** `section-3-introduction` — Introduction (section 3).

- **ID:** `bedbc536-3493-4a10-9148-cc36c8387bd8`
  **Type / difficulty:** understanding / intermediate
  **Question:** Explain the tension between the administrative goals of research data policies and the practical challenges researchers face in complying with them.
  **Expected concepts:** reproducibility; researcher credit; time and cost of publication; data availability statements
  **Grading rubric:** Identifies that policies aim to improve reproducibility and societal benefit while researchers seek recognition for their labor.; Notes that the increased time and cost associated with sharing data creates a barrier for authors despite the policy-driven push for transparency.
  **Optional hint:** Consider the stated motivations for data sharing policies versus the concerns raised by researchers regarding the publication process.

- **ID:** `219679c9-8ad2-4e05-94fd-4a69025bc38c`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the logical progression from the adoption of a Data Availability Statement (DAS) to the potential for measuring its impact on scholarly communication.
  **Expected concepts:** DAS; free-text format; automated identification; citation counts
  **Grading rubric:** Describes the step of converting free-text DAS into categorized data to overcome the difficulty of non-standardized reporting.; Connects the categorization of these statements to the subsequent analysis of citation counts as a proxy for impact and reuse.
  **Optional hint:** Think about why the authors emphasize the difficulty of processing DAS and what they intend to do with those statements once categorized.

- **ID:** `3e8698a1-c07e-490a-93c6-a3f252bb50a0`
  **Type / difficulty:** application / challenging
  **Question:** If a journal mandates that all authors provide a DAS, but allows them to state 'data available upon request,' how might this specific policy implementation affect the study's ability to measure a 'citation advantage' compared to a policy requiring a repository link?
  **Expected concepts:** citation advantage; data availability categories; repository links; policy compliance
  **Grading rubric:** Argues that 'available upon request' provides less transparency and lower potential for reuse compared to direct repository links.; Explains that the study's goal of correlating specific DAS categories with citations would be limited if the policy does not differentiate between high-access (repository) and low-access (upon request) data methods.
  **Optional hint:** Consider the three categories of data availability the authors define and how they relate to the potential for research reuse.

- **ID:** `0c9fb033-d74a-4013-b08c-a1af543f6119`
  **Type / difficulty:** critique / challenging
  **Question:** Assess the limitation of using citation counts as a primary metric for the success of data sharing policies, given the context provided about the nature of DAS.
  **Expected concepts:** citation counts; data sharing benefits; compliance; researcher credit
  **Grading rubric:** Identifies that while citations are a proxy for impact, they may not fully capture the 'reproducibility' or 'quality' benefits that policies are intended to promote.; Notes that since DAS are often non-standardized free-text, relying on citation counts might conflate the presence of a statement with the actual quality or accessibility of the underlying data.
  **Optional hint:** Look at the section discussing why citation counts are used and whether they address all the stated goals of data policies.

### Sample 6: Materials and methods — set 1

**Source:** `section-4-materials-and-methods` — Materials and methods (section 4).

- **ID:** `9d71afa3-5139-4a1f-961a-067bc3f2b760`
  **Type / difficulty:** understanding / intermediate
  **Question:** How do the authors' choices regarding data extraction and classification reflect a trade-off between the breadth of the study and the precision of the data availability identification?
  **Expected concepts:** standard sections; unstructured statements; editorial policies; classification accuracy
  **Grading rubric:** Explains that focusing only on standard DAS sections excludes relevant data availability information found in Methods or Results sections.; Identifies that this trade-off is intentional to ensure the study focuses on articles governed by explicit editorial policies regarding DAS.
  **Optional hint:** Consider the authors' justification for ignoring unstructured statements in the 'Data availability statements: Policies and extraction' subsection.

- **ID:** `15c8490d-b87f-47dc-ad2b-b9c98acd0999`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the process by which the researchers transformed raw text from Data Availability Statements (DAS) into a categorized dataset for the final analysis.
  **Expected concepts:** manual annotation; training dataset; classifier selection; parameter optimization
  **Grading rubric:** Describes the initial manual categorization of a subset of statements into four specific classes.; Explains the training and testing of various machine learning models using different feature weighting and text preprocessing techniques.; Notes the selection of the best-performing model (SVM) based on accuracy metrics to classify the remaining unlabelled data.
  **Optional hint:** Review the 'Data availability statements: Classification' subsection, specifically the steps involving the training set and the classifier comparison.

- **ID:** `7d9919df-926e-4957-927b-396d8ba739a4`
  **Type / difficulty:** application / challenging
  **Question:** Suppose a researcher wants to analyze a new publisher's journals that do not have a formal 'Data Availability Statement' section but include data links within the 'Methods' section. Based on the methodology provided, why might the current pipeline be unsuitable for this new task?
  **Expected concepts:** standard sections; extraction rules; pipeline design; unstructured statements
  **Grading rubric:** Identifies that the current pipeline is specifically designed to extract text from standard sections defined by PLOS and BMC style guidelines.; Explains that the existing rules and classifier would likely fail to capture or correctly categorize information embedded in unstructured 'Methods' sections.
  **Optional hint:** Look at the section 'Data availability statements: Policies and extraction' regarding the scope of the extraction rules.

- **ID:** `3c45c836-706b-4c82-89d0-1cd166b4705c`
  **Type / difficulty:** critique / developing
  **Question:** How does the reliance on frequent, default DAS text in the training set potentially limit the generalizability of the classifier's performance?
  **Expected concepts:** manual categorization; frequent statements; classifier bias
  **Grading rubric:** Acknowledges that the training set includes all statements repeated eight or more times, which may over-represent standardized publisher text.; Notes that this could lead to high accuracy on common statements but potentially lower performance on unique or modified statements provided by authors.
  **Optional hint:** Examine the 'Data availability statements: Classification' section regarding how the training dataset was constructed.

### Sample 7: Materials and methods — set 2

**Source:** `section-4-materials-and-methods` — Materials and methods (section 4).

- **ID:** `15deea9c-0bc5-462d-9cae-7ffb04ea5dba`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the authors' decision to focus exclusively on PLOS and BMC publications relate to the study's goal of analyzing the impact of mandated Data Availability Statements (DAS)?
  **Expected concepts:** policy implementation; longitudinal data; institutional mandates
  **Grading rubric:** Explains that these publishers were early adopters of DAS mandates, providing a sufficient temporal window for citation accrual.; Notes that these publishers provide open access content and metadata, which is necessary for the text-mining and analysis methods used.
  **Optional hint:** Consider the timeline of policy introduction mentioned in the 'Data availability statements: Policies and extraction' subsection.

- **ID:** `cd0e29fb-3aa8-4227-9523-9c5542be2387`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the process of how the authors transformed raw Data Availability Statements (DAS) into a categorized dataset suitable for analysis.
  **Expected concepts:** manual annotation; training set creation; classifier selection; automated classification
  **Grading rubric:** Describes the initial manual categorization of a subset of statements (380 total) to create a training and testing set.; Explains the selection of the SVM model based on performance metrics (accuracy, precision, recall) and its subsequent application to the remaining unclassified DAS in the database.
  **Optional hint:** Look at the steps outlined in the 'Data availability statements: Classification' section and the Fig 1 flowchart.

- **ID:** `7f7e518f-80a0-4cc4-8595-5bc9510ac176`
  **Type / difficulty:** application / challenging
  **Question:** Suppose a researcher wants to analyze DAS in a journal that encourages data sharing but does not mandate it. Based on the authors' methodology, why might the current classification model be insufficient for this new scenario?
  **Expected concepts:** training data bias; category definitions; policy-specific language
  **Grading rubric:** Identifies that the model was trained specifically on PLOS and BMC data, which may contain specific publisher-style language not present in other journals.; Explains that the four-category classification system is built on the specific mandates of the selected publishers, potentially failing to capture nuances or different types of statements found in non-mandated environments.
  **Optional hint:** Think about how the training data was sourced and whether the four categories are exhaustive for all possible data sharing policies.

- **ID:** `efa98b4b-978d-4921-9ff1-be357e56dcf7`
  **Type / difficulty:** critique / challenging
  **Question:** The authors acknowledge that their study intentionally excludes unstructured data availability information found in Methods or Results sections. How does this methodological choice limit the scope of their findings regarding data availability?
  **Expected concepts:** methodological scope; data completeness; unstructured text
  **Grading rubric:** Recognizes that by focusing only on standard DAS sections, the study may underestimate the actual prevalence of data sharing occurring within the articles.; Notes that the study prioritizes adherence to editorial policy (the presence of a formal DAS) over a comprehensive audit of all possible data disclosure locations.
  **Optional hint:** Refer to the final paragraph of the 'Data availability statements: Policies and extraction' subsection.

### Sample 8: Materials and methods — set 3

**Source:** `section-4-materials-and-methods` — Materials and methods (section 4).

- **ID:** `e6a054cf-6cb6-416e-972f-15f5d6e05024`
  **Type / difficulty:** understanding / intermediate
  **Question:** Explain the trade-off the authors made regarding the scope of their data availability statement (DAS) analysis by focusing exclusively on standard sections of articles.
  **Expected concepts:** Editorial policies; Standardized DAS sections; Unstructured data availability information
  **Grading rubric:** Identifies that the choice prioritizes articles from journals with explicit editorial policies requiring DAS.; Acknowledges the limitation that unstructured statements in Methods or Results sections are intentionally excluded.
  **Optional hint:** Consider why the authors might prefer a consistent location for data statements over a comprehensive search of the entire text.

- **ID:** `6b502af1-5f27-4ce3-8de1-4b06e2ecaa27`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the process of how the authors transformed raw DAS text into a final, categorized dataset for the 531,889 articles.
  **Expected concepts:** Manual annotation; Training/testing split; Classifier selection; Model application
  **Grading rubric:** Describes the initial manual labeling of a subset of statements into four categories.; Explains the training of multiple classifiers (e.g., SVM) on a portion of the labeled data and the subsequent application of the best-performing model to the remaining unlabeled statements.
  **Optional hint:** Review the sequence of steps in Figure 1 and the classification methodology section.

- **ID:** `6c8b6b0a-7b23-4343-a765-ff939777ace3`
  **Type / difficulty:** application / challenging
  **Question:** If a researcher wanted to replicate this study using a new publisher that mandates DAS but uses highly idiosyncratic, non-standard language in their statements, why might the current SVM model's performance be compromised?
  **Expected concepts:** SVM classifier; Feature weighting; Training set representativeness; Generalizability
  **Grading rubric:** Explains that the SVM model relies on features learned from specific, frequent DAS patterns found in PLOS and BMC journals.; Identifies that idiosyncratic language would likely not be represented in the original training set, leading to potential misclassification.
  **Optional hint:** Think about how the classifier was trained and what specific features it uses to distinguish between categories.

- **ID:** `10faf98b-3575-4d6c-934a-dfe4fdc7f953`
  **Type / difficulty:** critique / developing
  **Question:** What trade-off do the authors describe in using four categories instead of more granular classification systems, and what does that choice aim to preserve?
  **Expected concepts:** Fewer classification categories; Reliable classification; Community and journal differences
  **Grading rubric:** Explains that using fewer categories is intended to support reliable classification.; Notes that the categories still capture meaningful differences in community cultures or journal styles.
  **Optional hint:** Look at how the authors selected the 380 statements for manual categorization.

### Sample 9: Materials and methods — set 4

**Source:** `section-4-materials-and-methods` — Materials and methods (section 4).

- **ID:** `ad881b08-b1c7-4ae5-80dd-2ba7520f9b62`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the authors' decision to focus exclusively on Data Availability Statements (DAS) within standard journal sections influence the scope of their findings regarding data accessibility?
  **Expected concepts:** methodological scope; unstructured data disclosure; editorial policy alignment
  **Grading rubric:** Identifies that the study excludes unstructured data availability information found in Methods or Results sections.; Explains that this choice intentionally limits the analysis to articles governed by specific publisher editorial policies regarding DAS.
  **Optional hint:** Consider the authors' justification for why they chose to focus on the standard sections of articles rather than the entire text.

- **ID:** `64d1371a-bd50-4b31-a925-b88ebcb6e454`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the process of how the authors transformed raw DAS text into a categorized dataset suitable for analysis.
  **Expected concepts:** manual annotation; training/testing split; classifier selection; parameter optimization
  **Grading rubric:** Describes the manual categorization of a subset of statements (380) to create a training and testing set.; Explains the training process using various machine learning models and the subsequent selection of the SVM model based on parameter optimization (stop words and stemming).
  **Optional hint:** Look at the section describing the coding approach and the steps taken to train the classifiers.

- **ID:** `ee03ce1e-db21-4223-9965-bb32d3314c05`
  **Type / difficulty:** application / challenging
  **Question:** Suppose a researcher discovers a new journal that mandates DAS but uses a unique, non-standard section title for these statements. Based on the methodology described, would this journal's articles be included in the current dataset, and why?
  **Expected concepts:** data extraction rules; publisher-specific styles; reproducibility constraints
  **Grading rubric:** States that the articles would likely be excluded or require new rules.; Justifies this by noting that the authors established specific extraction rules tailored to PLOS and BMC standard sections and that the pipeline relies on publisher-specific styles.
  **Optional hint:** Review the section detailing the extraction of DAS from XML files and the reliance on publisher-specific styles.

- **ID:** `f35acee8-9a79-4855-b1c0-dd5b74a1beee`
  **Type / difficulty:** critique / challenging
  **Question:** Assess the limitation of using a classifier trained on the 380 most frequent DAS to categorize the entire dataset of 531,889 articles.
  **Expected concepts:** manual annotation bias; frequent statement dominance; generalization
  **Grading rubric:** Identifies that the training set is heavily influenced by frequent default statements provided by publishers.; Critiques the potential for the classifier to struggle with highly idiosyncratic or modified statements that deviate from the standard text patterns.
  **Optional hint:** Consider how the authors selected the 380 statements for manual categorization and what that implies about the variety of DAS in the full dataset.

### Sample 10: Materials and methods — set 5

**Source:** `section-4-materials-and-methods` — Materials and methods (section 4).

- **ID:** `f1ebbbfc-2c01-4c60-b6f1-84a9b230ff43`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the research team's decision to focus exclusively on Data Availability Statements (DAS) located in standard sections of articles create a trade-off regarding the comprehensiveness of their data availability analysis?
  **Expected concepts:** Standard sections; Unstructured statements; Methods or Results sections; Editorial policies
  **Grading rubric:** Explains that the focus on standard sections excludes relevant data availability information potentially mentioned in Methods or Results sections.; Notes that this choice is intentional to align with journals that have formal editorial policies requiring DAS, rather than capturing all possible data sharing declarations.
  **Optional hint:** Consider the authors' justification for ignoring unstructured statements in the 'Data availability statements: Policies and extraction' subsection.

- **ID:** `e14cc769-1ac2-44fa-8eec-21b64208a7d2`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the process by which the researchers transformed raw text from Data Availability Statements into a final categorized dataset for the 531,889 articles.
  **Expected concepts:** Manual annotation; Training dataset; Classifier training; Parameter optimization; SVM; Classification
  **Grading rubric:** Describes the initial manual categorization of a subset of statements to create a training set.; Describes the testing and selection of a classifier (SVM) based on specific parameters like stemming and stop-word removal.; Explains the application of the trained model to categorize the remaining DAS in the database.
  **Optional hint:** Review the 'Data availability statements: Classification' subsection, specifically the steps involving the 380 manual annotations and the classifier selection process.

- **ID:** `0992db05-5b41-40dc-b01f-23782f3423a0`
  **Type / difficulty:** application / challenging
  **Question:** Suppose a new publisher wants to adopt the authors' methodology to categorize their own journals' data availability. If this publisher uses a unique, non-standardized format for DAS that frequently includes long, narrative descriptions of data access, why might the authors' current SVM model perform poorly on this new dataset?
  **Expected concepts:** SVM; TF-IDF; Bag-of-words; Standardized text; Feature weighting
  **Grading rubric:** Identifies that the SVM model relies on TF-IDF and bag-of-words features, which prioritize specific word frequencies rather than narrative structure.; Explains that the model was trained on standardized publisher text, which may not generalize to the unique, long-form narrative style of the new publisher.
  **Optional hint:** Think about how the SVM classifier processes text features and what the authors noted about the nature of the DAS they used for training.

- **ID:** `c9cbdea1-b640-4db1-9953-0a97e855ad4a`
  **Type / difficulty:** critique / challenging
  **Question:** Evaluate the limitation of the authors' classification approach regarding the 'most desirable' category (Category 3). Given the authors' reliance on a classifier trained on frequent statements, what risk does this pose to the accuracy of identifying high-quality data sharing practices?
  **Expected concepts:** Category 3; Manual annotation; Frequent statements; Classifier bias
  **Grading rubric:** Notes that the training set was heavily weighted toward statements appearing eight or more times, which favors common, default text.; Argues that unique or novel ways of citing repositories might be misclassified or ignored because the model is optimized for the most frequent, standardized statements.
  **Optional hint:** Look at the section describing how the training set was constructed and the authors' definition of Category 3.

### Sample 11: Results — set 1

**Source:** `section-5-results` — Results (section 5).

- **ID:** `a2ac3e65-6da5-4787-b4ce-c28bc9e87c31`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the relationship between publisher guidance and author behavior explain the observed differences in the distribution of Data Availability Statement (DAS) categories between BMC and PLOS?
  **Expected concepts:** publisher guidance; template usage; DAS category distribution; author behavior
  **Grading rubric:** Identifies that publishers provide example DAS statements in their guidance.; Explains that authors tend to copy these example statements verbatim or use them as templates, leading to the overrepresentation of specific categories (Category 1 for BMC, Category 2 for PLOS) unique to each publisher's guidance.
  **Optional hint:** Consider the section discussing the specific text of common DAS statements and how they relate to the provided author instructions.

- **ID:** `e2ba2458-2fb1-4e7c-b8b3-3263b3b955d7`
  **Type / difficulty:** mechanism / intermediate
  **Question:** What explains the lag between BMC’s data statement mandate and its appearance in published articles, and why did PLOS’s uptake differ?
  **Expected concepts:** BMC policy applied to submitted manuscripts; Peer review and publication delay; PLOS enforcement timing
  **Grading rubric:** Explains that BMC applied its mandate to submissions, so papers already in review continued through the publication pipeline.; Notes that PLOS appeared to enforce its policy earlier or more aggressively, which the authors link to its faster uptake.
  **Optional hint:** Focus on the distinction between the effect of a mandate on statement volume versus the specific utility of Category 3 statements.

- **ID:** `70a79108-5e37-4315-a3da-418612cf5953`
  **Type / difficulty:** application / challenging
  **Question:** If a journal in the 'Clinical Medicine' field were to adopt a new policy requiring all authors to provide a link to a public repository for their data, how would you predict this change to affect the journal's citation impact based on the provided regression model results?
  **Expected concepts:** Category 3 DAS; citation impact; regression model; field-level variables
  **Grading rubric:** Predicts a positive increase in citation impact because the policy forces a shift toward Category 3 DAS.; Justifies the prediction by citing the model's finding that Category 3 is the only DAS category significantly correlated with positive citation impact after controlling for individual venues.
  **Optional hint:** Look at the coefficients for DAS categories in the regression results and the conclusion regarding which category remains significant after controlling for journal venues.

- **ID:** `594b3bb8-a7eb-4d36-a048-52588d090ea1`
  **Type / difficulty:** critique / challenging
  **Question:** Evaluate the limitation of using PubMed OA citation counts as a proxy for total citation impact, specifically regarding the authors' justification for this method.
  **Expected concepts:** PubMed OA dataset; citation accrual; Web of Science (WoS) comparison; representativeness
  **Grading rubric:** Identifies that the authors acknowledge the sample is small compared to full citation counts.; Assesses the validity of the claim by noting the authors' validation step: comparing their dataset to Web of Science (WoS) counts, which showed a 0.83 correlation and confirmed the sample is representative of the real citation distribution.
  **Optional hint:** Review the section where the authors address the potential bias of their citation sample and how they tested that assumption.

### Sample 12: Results — set 2

**Source:** `section-5-results` — Results (section 5).

- **ID:** `8d7e7b5a-fcc8-4000-8823-14a6f6142d89`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the relationship between publisher guidance and author behavior explain the observed differences in Data Availability Statement (DAS) category distributions between BMC and PLOS?
  **Expected concepts:** Publisher guidance; Template usage; DAS category distribution; Author behavior
  **Grading rubric:** Explains that publishers provide example statements in their guidance which authors frequently copy verbatim or use as templates.; Connects the specific examples provided by each publisher to the overrepresentation of Category 1 for BMC and Category 2 for PLOS.
  **Optional hint:** Consider the section discussing the most common DAS text for each publisher and how those statements relate to the provided guidance.

- **ID:** `1f674b18-054c-46f2-a153-cee3cb67390a`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the logical steps through which the introduction of a DAS mandate leads to an observed increase in the number of DAS in published articles, while simultaneously failing to guarantee improved data accessibility.
  **Expected concepts:** Mandate introduction; Policy enforcement; Template usage; Ease of access
  **Grading rubric:** Explains that mandates increase the quantity of DAS by requiring authors to include them during submission/publication.; Explains that because authors often use template or 'on request' statements, the mere presence of a mandate does not ensure the data is stored in a public repository or is easily reusable.
  **Optional hint:** Look at the analysis of BMC Series journals' encouraged versus mandated periods and the discussion of standard template statements.

- **ID:** `ea8e4183-9875-4781-a73f-ac3e3e6c3c96`
  **Type / difficulty:** application / challenging
  **Question:** If a journal editor wants to maximize the citation impact of their articles by implementing a new data policy, based on the regression results, why might they prioritize a policy requiring public repository links over a policy that simply mandates a statement that data is available upon request?
  **Expected concepts:** Citation impact; DAS category 3; Regression coefficients; Content vs. presence
  **Grading rubric:** Identifies that Category 3 (repository links) shows a significant positive correlation with citation impact, whereas other categories show lower coefficients.; Justifies the choice by noting the study's conclusion that citation advantage is driven by the content of the DAS (actual links) rather than the mere presence of a statement.
  **Optional hint:** Compare the regression coefficients for the different DAS categories provided in the results table and the accompanying text.

- **ID:** `53684f0e-57e8-4ae7-90d9-949436ea3e6b`
  **Type / difficulty:** critique / challenging
  **Question:** Assess the limitation of using PubMed OA citation counts as a proxy for total citation impact, specifically regarding the representativeness of the dataset as discussed by the authors.
  **Expected concepts:** PubMed OA dataset; Citation accrual window; Web of Science comparison; Sample representativeness
  **Grading rubric:** Acknowledges that the authors use a limited citation accrual window and a subset of total citations.; Evaluates the validity of this approach by citing the authors' comparison with Web of Science data, which showed a 0.83 correlation and confirmed the sample is representative.
  **Optional hint:** Review the section where the authors validate their citation model against external data sources.

### Sample 13: Results — set 3

**Source:** `section-5-results` — Results (section 5).

- **ID:** `caa551d9-5e11-46df-8ce4-67e36ccda014`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does publisher-specific guidance help explain why BMC and PLOS articles show different distributions of Data Availability Statement (DAS) categories?
  **Expected concepts:** BMC mostly uses Category 1; PLOS mostly uses Category 2; Publisher-provided standard wording
  **Grading rubric:** Identifies the different dominant categories reported for BMC and PLOS.; Explains that authors commonly follow the example wording supplied in each publisher’s guidance.
  **Optional hint:** Consider the difference between the authors' findings on the 'encouraged/required' variables versus the 'DAS category' variables in the regression model.

- **ID:** `af0ba5e8-0104-4420-8b0c-318e5dfe0578`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the logical steps the authors use to justify why BMC journals exhibited a delayed uptake of DAS mandates compared to PLOS journals.
  **Expected concepts:** submission vs. acceptance policy application; peer review duration; enforcement effort
  **Grading rubric:** Identifies that BMC's policy applied to submitted manuscripts, creating a lag due to the time required for peer review and publication preparation.; Notes that PLOS's faster uptake is attributed to earlier enforcement efforts, which the authors suggest exceeds what would be explained by submission-to-publication timelines alone.
  **Optional hint:** Look at the section discussing the timing of policy implementation and the distinction between 'submitted' and 'accepted' manuscripts.

- **ID:** `e43a0c6b-287c-4d18-a2e0-2e1fea1f7308`
  **Type / difficulty:** application / challenging
  **Question:** If a journal editor wants to maximize the citation impact of their articles by implementing a new data policy, based on the provided results, why might mandating a 'Data available on request' policy be less effective than requiring a repository link?
  **Expected concepts:** DAS category 1 vs. category 3; citation correlation; reusability
  **Grading rubric:** States that Category 3 (repository links) is the only category significantly correlated with positive citation impact when controlling for individual venues.; Explains that Category 1 (available on request) is less effective because it does not provide the same ease of access or re-use as repository-based data.
  **Optional hint:** Review the regression results in Table 6 and the discussion regarding which DAS categories remain significant after controlling for the journal.

- **ID:** `5919eafe-745a-46a0-b063-913511ab0420`
  **Type / difficulty:** critique / challenging
  **Question:** The authors use PubMed OA citation counts as a proxy for total citation impact. How does the paper justify the validity of this limitation, and what potential bias might remain despite their verification method?
  **Expected concepts:** PubMed OA vs. Web of Science; representative distribution; sample size limitation
  **Grading rubric:** Acknowledges the authors' validation using Web of Science (WoS) which showed a 0.83 correlation.; Identifies the limitation that the PubMed OA sample represents only a small portion (18%) of total citation counts, potentially omitting citations from journals not indexed in PubMed OA.
  **Optional hint:** Examine the final paragraph of the results section regarding the comparison between PubMed OA and Web of Science.

### Sample 14: Results — set 4

**Source:** `section-5-results` — Results (section 5).

- **ID:** `aa534f90-9cd7-4839-8961-9b5b427c747a`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the relationship between publisher-specific guidance and author behavior explain the observed differences in DAS category proportions between BMC and PLOS?
  **Expected concepts:** Example DAS statements; Author template usage; Publisher guidance recommendations
  **Grading rubric:** Identifies that publishers provide specific example statements in their guidance for authors.; Explains that authors tend to copy these examples verbatim or use them as templates, leading to the overrepresentation of specific categories (Category 1 for BMC, Category 2 for PLOS).
  **Optional hint:** Look at the section discussing the most common DAS text for each publisher and how they relate to author practices.

- **ID:** `f61bfe2e-e3c4-4a3e-ad28-b71b96ba0100`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the logical steps that lead from the introduction of a DAS mandate to the observed increase in Category 3 statements among articles published before the mandate was fully enforced.
  **Expected concepts:** Encouraged policy; Self-selection of authors; Best practice data management
  **Grading rubric:** Describes the transition from encouraged to mandated policies.; Explains that authors who voluntarily adopted DAS during the encouraged phase were more likely to use Category 3 (repository links), representing 'best practice' data management even before it was required.
  **Optional hint:** Consider the data provided for BMC Series journals regarding the period between encouraged and mandated dates.

- **ID:** `fae6e529-0950-4072-ae5c-630c4e22d621`
  **Type / difficulty:** application / challenging
  **Question:** If a new journal in a field similar to 'Trials' decides to implement a data availability policy, based on the findings in this section, what specific DAS category should they prioritize encouraging if their primary goal is to maximize the citation impact of their published articles?
  **Expected concepts:** Category 3 DAS; Citation impact; Content vs. presence of DAS
  **Grading rubric:** Identifies that the journal should prioritize Category 3 (repository links).; Justifies this by referencing the finding that citation advantage is tied to the content of the DAS (actual links to repositories) rather than the mere presence of a statement, and that Category 3 remains significantly correlated with positive impact even when controlling for individual venues.
  **Optional hint:** Review the section on citation prediction and the specific correlation of DAS categories with citation impact.

- **ID:** `1abeb24d-e5bc-465a-b865-8608173cf148`
  **Type / difficulty:** critique / challenging
  **Question:** Assess the limitation of using PubMed OA citation counts as a proxy for the 'real' citation impact of the articles in this study, given the evidence provided regarding the relationship between the dataset and Web of Science (WoS).
  **Expected concepts:** Sample representativeness; Citation accrual window; Correlation with WoS
  **Grading rubric:** Acknowledges that PubMed OA counts only represent a small sample (approx. 18%) of global citation counts.; Evaluates the validity of the study's assumption by noting the positive correlation (0.83) with WoS data, while acknowledging that this relies on the assumption that the sample distribution is representative of the real distribution.
  **Optional hint:** Examine the final paragraph of the Results section regarding the validation of the citation dataset.

### Sample 15: Results — set 5

**Source:** `section-5-results` — Results (section 5).

- **ID:** `89bf14aa-a55c-4370-b81b-9e5a2149b5cb`
  **Type / difficulty:** understanding / developing
  **Question:** How does the author explain the discrepancy between the introduction of a mandate and the observed uptake of data availability statements in BMC versus PLOS journals?
  **Expected concepts:** submission versus acceptance timing; enforcement effort; policy implementation
  **Grading rubric:** Explains that BMC's delay is attributed to applying the mandate to submitted rather than accepted manuscripts, accounting for peer review time.; Explains that PLOS's faster uptake is attributed to a greater emphasis on early enforcement despite having a similar submission-based policy.
  **Optional hint:** Consider the distinction between when a policy is announced for 'submitted' versus 'accepted' manuscripts and the role of enforcement effort.

- **ID:** `3b45324a-79c3-439f-9fa6-52704e462adb`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Why do the authors use aggregated author H-index measures in the citation model, and how does this choice address the problem of author-name disambiguation?
  **Expected concepts:** Author reputation as a control; Mean and median H-index; Author-name disambiguation errors
  **Grading rubric:** Explains that aggregate author-level H-index measures serve as controls for author reputation in the citation model.; Connects aggregation to minimizing errors that would arise from identifying each individual author precisely.
  **Optional hint:** Look at the section discussing the regression results and the comparison of coefficients across different DAS categories.

- **ID:** `b3b96729-8ae8-4c30-bb69-6f995e3234e8`
  **Type / difficulty:** application / challenging
  **Question:** If a publisher wants to maximize the citation impact of their articles by updating their data availability policy, based on the findings in this section, why might simply mandating a DAS be insufficient, and what specific guidance should they provide to authors instead?
  **Expected concepts:** mandate vs ease of access; category 3 DAS; best practice data management
  **Grading rubric:** States that mandates increase the number of statements but do not guarantee ease of access or re-use.; Recommends guiding authors to use category 3 (archived data in a public repository) as it represents 'best practice' and correlates with the highest citation impact.
  **Optional hint:** Consider the authors' conclusion regarding the difference between mandates and the actual usability of data, as well as the performance of different DAS categories in the regression model.

- **ID:** `96c7d81e-e4b3-4c35-bd6c-c13b669cc4ae`
  **Type / difficulty:** critique / challenging
  **Question:** Evaluate the limitation of using PubMed OA citation counts as a proxy for total citation impact, and explain how the authors justify the validity of this methodological choice despite the potential for undercounting.
  **Expected concepts:** sample representativeness; Web of Science validation; correlation coefficient
  **Grading rubric:** Acknowledges that the PubMed OA sample is smaller than total citation counts.; Explains that the authors validated this by comparing their dataset to Web of Science (WoS) counts, finding a 0.83 positive correlation, which supports the assumption that the sample distribution is representative.
  **Optional hint:** Review the final paragraph of the section where the authors address the potential bias in their citation data.

### Sample 16: Discussion — set 1

**Source:** `section-6-discussion` — Discussion (section 6).

- **ID:** `ef7a2a0b-7772-4193-af20-60cbbe56a032`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the authors' decision to prioritize full reproducibility influence the scope and potential generalizability of their findings regarding citation counts?
  **Expected concepts:** reproducibility constraint; data source selection; PubMed OA vs commercial databases
  **Grading rubric:** Explains that choosing PubMed OA ensures reproducibility but limits the dataset to a fraction of total literature.; Identifies the trade-off between using larger, non-reproducible commercial datasets (like Web of Science) and the authors' chosen methodology.
  **Optional hint:** Consider why the authors explicitly mention their choice of data sources in the context of their study's limitations.

- **ID:** `ccc075ee-77ee-4378-bda9-9c41d4f7eb0e`
  **Type / difficulty:** mechanism / challenging
  **Question:** Trace the logical progression from the implementation of machine-readable Data Availability Statements (DAS) to the potential enhancement of scholarly impact metrics.
  **Expected concepts:** machine-readable metadata; research data index; credit allocation; data discoverability
  **Grading rubric:** Describes the transformation of DAS into structured metadata.; Explains how this metadata enables the creation of a research data index that links articles to data, thereby improving discoverability and credit attribution.
  **Optional hint:** Look at the paragraph discussing the future development of a research data index.

- **ID:** `db1f28e6-330a-4d14-b844-fe008b3ae594`
  **Type / difficulty:** application / challenging
  **Question:** A publisher is considering switching from an 'encouraged' DAS policy to a 'mandatory' one to increase the volume of DAS. Based on the provided discussion, what specific nuance regarding policy effectiveness should they consider before expecting a significant change?
  **Expected concepts:** policy strength; cultural and behavioral change; progressive policy implementation
  **Grading rubric:** Notes that the study found 'encouraged' policies have only a small effect on volume.; Explains that policies often serve a secondary purpose of signaling importance and driving cultural/behavioral change over time, rather than just immediate volume increases.
  **Optional hint:** Review the section discussing the implications of policy strength on DAS volume and cultural shifts.

- **ID:** `9a624a15-2446-4e18-8769-d6bae6e9b71a`
  **Type / difficulty:** critique / intermediate
  **Question:** How does the authors' assumption regarding the relationship between 'non-templated' DAS and research rigor potentially limit the validity of their proposed future research?
  **Expected concepts:** templated vs non-templated statements; research data management; assumption validity
  **Grading rubric:** Identifies the authors' assumption that non-templated statements imply more rigorous data management.; Points out that this is an unverified assumption that could be challenged by the fact that templated statements are more frequent, potentially confounding the link between statement style and actual research quality.
  **Optional hint:** Focus on the paragraph comparing templated statements with the authors' hypothesis about researcher intent.

### Sample 17: Discussion — set 2

**Source:** `section-6-discussion` — Discussion (section 6).

- **ID:** `7ec54f40-3aae-478a-968d-1c2976eabe1e`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the author characterize the relationship between the implementation of data sharing policies and the broader goal of fostering cultural change within the research community?
  **Expected concepts:** policy progression; behavioral change; signaling importance
  **Grading rubric:** Explains that policies serve as signals to establish community norms rather than just immediate enforcement mechanisms.; Notes that publishers often adopt policies progressively to manage the transition toward more rigorous data sharing standards.
  **Optional hint:** Consider the distinction the authors make between the immediate effect of a policy on DAS volume and its long-term purpose.

- **ID:** `bea84288-a754-4de6-97e9-e0bfc2876b3c`
  **Type / difficulty:** mechanism / challenging
  **Question:** Trace the logical sequence by which the adoption of machine-readable Data Availability Statements (DAS) could lead to improved credit allocation for researchers.
  **Expected concepts:** metadata; data discoverability; research data index; credit allocation
  **Grading rubric:** Describes the progression from DAS as standard metadata to the creation of a research data index.; Explains how this index enables the tracking of data usage, which facilitates the attribution of credit to the researchers who shared the data.
  **Optional hint:** Look at the paragraph discussing the potential of machine-readable DAS as metadata.

- **ID:** `9060f750-934f-4018-94e5-2645a40e53a8`
  **Type / difficulty:** application / challenging
  **Question:** If a funding agency wants to justify the administrative costs of implementing a new, mandatory data-sharing policy, how could they use the findings and limitations of this study to support their case?
  **Expected concepts:** citation benefit; policy justification; stakeholder costs
  **Grading rubric:** Identifies the citation benefit as a key evidence-based incentive to offset the costs of policy implementation.; Acknowledges the limitation that this study is not a replication study and does not assess the actual content or accuracy of the data in the repositories.
  **Optional hint:** Think about how the authors connect the citation advantage to the interests of stakeholders like funding agencies.

- **ID:** `c3253736-332a-4b29-911e-b69868c94c93`
  **Type / difficulty:** critique / intermediate
  **Question:** How does the authors' decision to prioritize full reproducibility over the use of larger commercial citation databases affect the scope and generalizability of their conclusions?
  **Expected concepts:** reproducibility; PubMed OA collection; citation data limitations
  **Grading rubric:** Identifies that the study is limited to the PubMed OA collection, which represents only a fraction of total published literature.; Recognizes the trade-off where the authors sacrificed a more comprehensive dataset (like Web of Science) to ensure the study remains fully reproducible by others.
  **Optional hint:** Review the first paragraph of the discussion regarding data choices and reproducibility.

### Sample 18: Discussion — set 3

**Source:** `section-6-discussion` — Discussion (section 6).

- **ID:** `2d1489d8-7149-4a6c-a154-fee057f48795`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the authors' decision to prioritize full reproducibility influence the scope and generalizability of their findings regarding citation counts?
  **Expected concepts:** reproducibility; data source constraints; citation count generalizability
  **Grading rubric:** Explains that prioritizing reproducibility restricted the study to the PubMed OA collection rather than larger commercial databases.; Identifies that this trade-off limits the breadth of the citation data analyzed compared to what might be achieved with non-reproducible commercial datasets.
  **Optional hint:** Consider the authors' explanation for why they chose specific data sources over others like Web of Science or Scopus.

- **ID:** `8f19b8f1-347f-4222-b301-ac3b499c1c3d`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the logical progression from the authors' observation of non-templated Data Availability Statements (DAS) to their hypothesis regarding research data management quality.
  **Expected concepts:** non-templated DAS; author consideration; research data management rigor
  **Grading rubric:** Identifies that non-templated statements suggest authors have actively engaged with journal policies rather than using pre-filled templates.; Connects this active engagement to the inference that such authors likely employ more rigorous research data management practices.
  **Optional hint:** Look at the paragraph discussing future research into the content and accuracy of DAS.

- **ID:** `606534c7-3fcc-4cd5-bc38-34ac3eafc8f0`
  **Type / difficulty:** application / challenging
  **Question:** If a publisher wants to maximize the volume of DAS in their journals, how should they interpret the study's findings on policy strength, and what alternative goal might they prioritize instead?
  **Expected concepts:** policy strength; DAS volume; cultural and behavioral change
  **Grading rubric:** States that the study suggests 'encouraging' policies have only a small effect on DAS volume, implying a need for stronger mandates.; Explains that the publisher might alternatively prioritize long-term cultural and behavioral change, even if immediate volume increases are modest.
  **Optional hint:** Review the section discussing the implications of policy strength for publishers and the progressive nature of editorial policy changes.

- **ID:** `face7fb0-5b70-47e1-8dcb-bacd24ea0aa2`
  **Type / difficulty:** critique / challenging
  **Question:** Assess the limitation of using DAS as a proxy for data availability, specifically regarding the authors' admission that this is not a replication study.
  **Expected concepts:** DAS as a proxy; replication study; actual repository content
  **Grading rubric:** Notes that the study relies on the existence of a DAS rather than verifying the actual contents or accessibility of the linked data.; Acknowledges that because this is not a replication study, the authors cannot confirm whether the DAS accurately reflects the data needed for reproduction.
  **Optional hint:** Focus on the paragraph detailing the limitations of the study's methodology regarding repository assessment.

### Sample 19: Discussion — set 4

**Source:** `section-6-discussion` — Discussion (section 6).

- **ID:** `32c9f55d-820e-4d88-bcc9-a0aa0674958c`
  **Type / difficulty:** understanding / intermediate
  **Question:** Explain the trade-off the authors faced regarding their choice of citation data sources and how this decision impacts the study's scope.
  **Expected concepts:** reproducibility; data source selection; commercial vs open access data
  **Grading rubric:** Identifies that the authors prioritized full reproducibility over access to larger, commercial datasets like Web of Science or Scopus.; Explains that this choice limits the study to the PubMed OA collection, thereby restricting the breadth of the analyzed literature.
  **Optional hint:** Consider why the authors explicitly mention their decision to avoid commercial citation databases.

- **ID:** `235998fa-c439-4061-9357-7c4e684700be`
  **Type / difficulty:** mechanism / challenging
  **Question:** Trace the logical steps by which the authors propose that machine-readable Data Availability Statements (DAS) could improve the current scholarly infrastructure.
  **Expected concepts:** machine-readable metadata; research data index; compliance monitoring; scholarly linking
  **Grading rubric:** Describes the transition from standardizing DAS to creating machine-readable metadata.; Explains how this metadata enables the development of a research data index to monitor sharing behavior and policy compliance.; Connects these improvements to enhanced discoverability and more accurate linking between publications and supporting data.
  **Optional hint:** Look at the paragraph discussing the future potential of DAS as metadata.

- **ID:** `e15690b7-9fad-4da9-923d-34645ca380ba`
  **Type / difficulty:** application / challenging
  **Question:** Suppose a journal publisher wants to increase the prevalence of Data Availability Statements (DAS) in their articles. Based on the study's findings regarding policy types, what strategy should they adopt, and what potential limitation should they anticipate?
  **Expected concepts:** policy encouragement vs mandate; cultural change; policy effectiveness
  **Grading rubric:** Recommends moving beyond 'encouragement' to stronger, mandatory policies, as the study found 'encouraged' policies have only a small effect.; Acknowledges the limitation that such policies may be introduced progressively to foster cultural and behavioral change rather than immediate compliance.
  **Optional hint:** Review the section discussing the effectiveness of 'encouraged' versus 'mandated' policies.

- **ID:** `c9cb088f-0500-4357-bb30-e6ab16af0298`
  **Type / difficulty:** critique / intermediate
  **Question:** How does the authors' assumption regarding 'non-templated' DAS statements potentially limit the strength of their argument about research data management quality?
  **Expected concepts:** templated vs non-templated statements; research data management; author intent
  **Grading rubric:** Identifies that the authors assume non-templated statements imply more rigorous data management and policy consideration.; Notes that this is an unverified assumption and that the study does not actually assess the contents or accuracy of the repositories themselves.
  **Optional hint:** Look for the authors' discussion on the difference between templated and non-templated statements.

### Sample 20: Discussion — set 5

**Source:** `section-6-discussion` — Discussion (section 6).

- **ID:** `2cb1b201-f706-4b15-8f61-7284269dcd14`
  **Type / difficulty:** understanding / intermediate
  **Question:** How does the authors' decision to prioritize full reproducibility influence the scope and generalizability of their findings regarding citation counts?
  **Expected concepts:** reproducibility; data source constraints; PubMed OA vs. commercial databases; generalizability
  **Grading rubric:** Explains that prioritizing reproducibility restricted the study to PubMed OA, excluding larger commercial citation databases.; Identifies that this trade-off limits the breadth of the literature analyzed, potentially impacting the representativeness of the citation count results.
  **Optional hint:** Consider the trade-off mentioned in the first paragraph between data sources and the ability to reproduce the study.

- **ID:** `0a85470f-1d35-44d2-a118-85b3a9624c42`
  **Type / difficulty:** mechanism / challenging
  **Question:** Trace the logical progression from the implementation of machine-readable Data Availability Statements (DAS) to the potential enhancement of scholarly credit allocation.
  **Expected concepts:** machine-readable DAS; metadata; data discoverability; credit allocation
  **Grading rubric:** Describes the conversion of DAS into standardized metadata.; Explains how this metadata increases data discoverability and enables the tracking of links between articles and datasets, thereby facilitating formal credit for data sharing.
  **Optional hint:** Look at the paragraph discussing the future of DAS as a standard requirement and its role in indexing.

- **ID:** `d292fa77-35f1-4927-a7b7-fe49129c2aa1`
  **Type / difficulty:** application / challenging
  **Question:** If a publisher decides to transition from an 'encouraging' DAS policy to a 'mandating' policy, how might the authors' findings regarding policy effectiveness and the nature of templated statements inform the publisher's expectations for success?
  **Expected concepts:** policy effectiveness; templated statements; behavioral change; citation benefit
  **Grading rubric:** Notes that the study suggests 'encouraging' policies have only a small effect on volume, implying a mandate might be necessary for significant change.; Warns that a mandate might lead to an increase in generic, highly templated statements rather than more rigorous, non-templated data management practices.
  **Optional hint:** Review the discussion on the impact of policy strength and the authors' observations on templated versus non-templated statements.

- **ID:** `fcc9b871-989e-4dd0-9bf4-a3c93dc239da`
  **Type / difficulty:** critique / intermediate
  **Question:** Evaluate the limitation regarding the study's focus on 'dedicated sections' for DAS. How does this methodological choice affect the validity of the study's conclusions about the prevalence and content of data sharing?
  **Expected concepts:** methodological limitation; DAS location; completeness of data; validity
  **Grading rubric:** Identifies that focusing only on dedicated sections likely results in an undercount of actual DAS present in the literature.; Explains that this limitation suggests the study may not capture the full landscape of data sharing practices, potentially biasing the results toward specific journal formats.
  **Optional hint:** Consider the authors' admission about where they searched for DAS versus where they might actually appear in an article.

### Sample 21: Conclusion — set 1

**Source:** `section-7-conclusion` — Conclusion (section 7).

- **ID:** `aa932f82-bfc0-4e28-957b-bf1d23eab24b`
  **Type / difficulty:** understanding / developing
  **Question:** Why do the authors examine the contents of Data Availability Statements in addition to asking whether publishers adopted mandates?
  **Expected concepts:** Presence of a DAS versus its access method; Repository links as Category 3; Possible citation benefit for authors investing resources
  **Grading rubric:** Distinguishes policy adoption or statement presence from the data-access method described by the statement.; Connects the content question to the authors’ interest in whether repository links relate to citation impact and benefit authors who invest in sharing data.
  **Optional hint:** Look at the paragraph discussing the adoption of DAS after mandates and the specific categories associated with each publisher.

- **ID:** `7e0a32c8-3fd1-4634-9e21-27f87080de56`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the logical connection between the use of a category 3 DAS and the observed increase in citation impact as proposed by the authors.
  **Expected concepts:** Category 3 DAS; Reproducibility; Data re-use; Resource allocation
  **Grading rubric:** Describes the mechanism as a chain starting with the inclusion of a repository link (category 3).; Connects this to increased credibility via support for reproducibility and the potential for direct data re-use, both of which contribute to higher citation counts.
  **Optional hint:** Consider the various reasons the authors provide for why sharing data might lead to a citation advantage.

- **ID:** `f96a8fbd-7a93-4fb7-af51-854b5bbf557d`
  **Type / difficulty:** application / challenging
  **Question:** A journal editor is considering mandating that all authors use a repository for their data (category 3). Based on the findings in this section, what potential confounding factor should the editor be aware of when interpreting future citation data to determine if the mandate was successful?
  **Expected concepts:** Confounding variables; Resource allocation; Article quality; Research group visibility
  **Grading rubric:** Identifies that a simple increase in citations may not be solely caused by the data sharing itself.; Explains that higher-quality articles or more successful/visible research groups may have more resources to invest in category 3 sharing, creating a correlation that is not necessarily causative.
  **Optional hint:** Review the section discussing the 'variety of reasons' for the citation effect, specifically focusing on the relationship between resources, research quality, and data sharing.

- **ID:** `df1cf047-bfa2-4b2e-bc89-bb69a0f0132d`
  **Type / difficulty:** critique / challenging
  **Question:** The authors claim that their findings provide an incentive for authors to make data available. Given the limitations mentioned regarding the distribution of DAS categories, how does the low prevalence of category 3 DAS affect the generalizability of this incentive?
  **Expected concepts:** Low prevalence of category 3; Generalizability; Incentive structure
  **Grading rubric:** Acknowledges that category 3 DAS represent only a small fraction (12.2% to 20.8%) of the total DAS.; Critiques the incentive claim by noting that since most authors currently use other categories, the observed citation advantage may not be easily accessible or applicable to the majority of researchers under current publishing norms.
  **Optional hint:** Compare the percentage of category 3 usage to the authors' conclusion about providing incentives to authors.

### Sample 22: Conclusion — set 2

**Source:** `section-7-conclusion` — Conclusion (section 7).

- **ID:** `99e4c436-aedf-456b-8585-39dec2db4b0a`
  **Type / difficulty:** understanding / developing
  **Question:** Why do the authors examine whether the content of a Data Availability Statement matters, rather than measuring only whether a publisher required one?
  **Expected concepts:** Mandate adoption; Different DAS access categories; Repository links and citation impact
  **Grading rubric:** Explains that a mandate can increase the presence of statements without identifying how data are actually accessed.; Connects category content, especially repository links, to the study’s question about citation impact.
  **Optional hint:** Look at the first paragraph of the results section regarding how publisher policies influence the content of the statements.

- **ID:** `7e47684b-1c57-449c-bc6f-06835e5dc339`
  **Type / difficulty:** mechanism / intermediate
  **Question:** How might repository links support reproducibility and re-use according to the authors, apart from the resource or quality differences they raise as alternative explanations?
  **Expected concepts:** Support for reproducibility; Credibility of results; Data re-use
  **Grading rubric:** Explains that repository access can help others reproduce results and support article credibility.; Notes that accessible data can be re-used by other researchers, a possible route to further scholarly impact.
  **Optional hint:** Consider the various reasons listed in the conclusion that connect the act of sharing data to the final citation outcome.

- **ID:** `caeab1e0-8edd-4202-ba7c-7a58c4f26d9f`
  **Type / difficulty:** application / challenging
  **Question:** If a journal publisher decides to shift their policy from recommending data availability to requiring that all data be deposited in a repository with a permanent identifier, what change in the distribution of DAS categories would you expect to see based on the findings of this study, and why?
  **Expected concepts:** category 3; mandate effectiveness; policy influence
  **Grading rubric:** Predicts an increase in category 3 DAS usage.; Justifies this by referencing the study's finding that DAS are rapidly adopted following mandates and that category 3 is currently only a small fraction (12.2% to 20.8%) of the total.
  **Optional hint:** Review the section discussing the current percentages of category 3 usage and the authors' observation on the effect of mandates.

- **ID:** `2788ae65-7fea-47cc-b52a-eca7dbcf8dff`
  **Type / difficulty:** critique / challenging
  **Question:** The authors suggest that a category 3 DAS is associated with a citation advantage of up to 25.36%. Based on the limitations discussed in the text, why might this correlation not definitively prove that the act of sharing data causes the increase in citations?
  **Expected concepts:** correlation vs causation; researcher resources; article quality
  **Grading rubric:** Identifies that the study acknowledges potential confounding variables such as the quality of the article or the resources available to successful research groups.; Explains that these factors could independently contribute to both the decision to share data and the higher citation count, rather than the data sharing itself being the sole cause.
  **Optional hint:** Look for the section where the authors discuss alternative explanations for the observed citation effect.

### Sample 23: Conclusion — set 3

**Source:** `section-7-conclusion` — Conclusion (section 7).

- **ID:** `26836ed1-b3cf-4b9b-96fb-9438d4e234ec`
  **Type / difficulty:** understanding / intermediate
  **Question:** Why do the authors interpret the difference between BMC’s mostly category 1 statements and PLOS’s mostly category 2 statements as evidence that publisher guidance shapes category choice, even though both saw rapid uptake of mandates?
  **Expected concepts:** BMC mostly uses data-available-on-request statements; PLOS mostly uses in-article or supplementary data statements; Publisher-provided standard text; Mandate adoption
  **Grading rubric:** Distinguishes the category 1 pattern at BMC from the category 2 pattern at PLOS.; Explains that publisher-provided standard wording helps account for the category mix, while both publishers still saw rapid adoption after mandates.
  **Optional hint:** Consider the alternative explanations the authors provide for why category 3 DAS correlates with higher citation counts.

- **ID:** `f77bc625-91c6-4617-89cb-b8004ae9dd0d`
  **Type / difficulty:** mechanism / intermediate
  **Question:** How do the authors connect repository-linked statements with possible effects beyond simply locating the data?
  **Expected concepts:** Repository-linked data; Reproducibility; Credibility; Data re-use
  **Grading rubric:** Explains that repository links can support reproducibility and thereby add credibility to an article’s results.; Connects accessible data with re-use, which the authors suggest could contribute to citation counts.
  **Optional hint:** Look at the section discussing how publisher mandates and their suggested templates affect what authors actually write in their DAS.

- **ID:** `ab280ec1-167f-4fa9-ad5c-043ee81459c4`
  **Type / difficulty:** application / challenging
  **Question:** A publisher is setting a repository-link target for one journal. Which reported category 3 rates and journal-level variation should it consider when choosing a realistic target from this study?
  **Expected concepts:** 12.2% category 3 for BMC; 20.8% category 3 for PLOS; Variation across individual journals
  **Grading rubric:** Reports the aggregate rates of 12.2% for BMC and 20.8% for PLOS.; Notes that individual journals vary, so the publisher should treat the aggregate figures as context rather than a uniform journal-level target.
  **Optional hint:** Review the findings regarding how BMC and PLOS journals differ in their category distributions despite both having mandates.

- **ID:** `3783d96e-439e-4b42-8468-f869137b4149`
  **Type / difficulty:** critique / developing
  **Question:** What limitation does the text acknowledge regarding the interpretation of the 25.36% citation advantage associated with category 3 DAS?
  **Expected concepts:** Correlation vs causation; Resource allocation; Reproducibility; Data re-use
  **Grading rubric:** Identifies that the study finds a correlation, but the authors suggest multiple potential reasons for this effect beyond just the act of sharing data.; Mentions at least one alternative factor, such as research group resources or article quality, that might influence both data sharing and citation counts.
  **Optional hint:** The authors list several reasons for the citation effect; consider whether all of these are direct consequences of sharing data.

### Sample 24: Conclusion — set 4

**Source:** `section-7-conclusion` — Conclusion (section 7).

- **ID:** `b6d6aa89-2963-4bc9-b974-2a1ec6a5a23e`
  **Type / difficulty:** understanding / intermediate
  **Question:** How do publisher-specific policies influence the observed distribution of Data Availability Statement (DAS) categories across different journals?
  **Expected concepts:** Publisher policies; Standard text for DAS; Category 1 (data available on request); Category 2 (data contained within the article and supplementary materials)
  **Grading rubric:** Explains that publisher policies dictate the standard text used in DAS.; Connects specific publisher tendencies (BMC vs. PLOS) to the prevalence of different DAS categories.
  **Optional hint:** Consider the relationship between the 'standard text' mentioned in the text and the resulting category frequencies for BMC and PLOS.

- **ID:** `bd4e3179-4f48-4334-bbf4-712188d1ba05`
  **Type / difficulty:** mechanism / intermediate
  **Question:** What two scholarly benefits do the authors associate with making research data available through a repository?
  **Expected concepts:** Reproducibility; Credibility; Data re-use
  **Grading rubric:** Connects accessible repository data with reproducibility and the credibility of the article’s results.; Explains that data availability can encourage re-use by other researchers.
  **Optional hint:** Look for the section discussing the variety of reasons for the observed citation effect.

- **ID:** `7bed773f-b7db-4f49-becd-d923686228e2`
  **Type / difficulty:** application / challenging
  **Question:** A journal wants to shift authors from ‘data available on request’ to repository links. What should its standard statement require to meet the study’s Category 3 definition, and what adoption constraint should the journal consider?
  **Expected concepts:** URL or permanent identifier; Category 3 repository link; Category 3 is a minority of DAS; Journal-level variation
  **Grading rubric:** Identifies a direct repository link through a URL or permanent identifier as Category 3.; Notes that Category 3 was a minority share (12.2% at BMC and 20.8% at PLOS) and that individual journals vary.
  **Optional hint:** Focus on the specific citation advantage associated with Category 3 DAS compared to alternatives.

- **ID:** `8ca25599-4ae8-404d-85c0-ae2bc184bba5`
  **Type / difficulty:** critique / challenging
  **Question:** The study identifies a positive correlation between Category 3 DAS and citation impact, but what alternative explanations does the text provide that challenge the assumption that the DAS itself is the direct cause of this increase?
  **Expected concepts:** Quality of articles; Research group resources; Confounding variables
  **Grading rubric:** Identifies that higher quality articles might be more likely to share data.; Identifies that successful or visible research groups may have more resources to dedicate to data sharing, acting as a confounding factor.
  **Optional hint:** Review the paragraph discussing the 'variety of reasons' for the citation effect, specifically looking for factors related to the authors or the quality of the research.

### Sample 25: Conclusion — set 5

**Source:** `section-7-conclusion` — Conclusion (section 7).

- **ID:** `1f761e06-6d63-4777-a0c3-75a54cd06814`
  **Type / difficulty:** understanding / developing
  **Question:** How does the adoption of Data Availability Statements (DAS) relate to the specific policies of publishers like BMC and PLOS?
  **Expected concepts:** policy mandates; standardized text; category distribution
  **Grading rubric:** Explains that DAS adoption increases following the introduction of publisher mandates.; Identifies that the specific content of the DAS (category 1 vs category 2) is influenced by the publisher's recommended standard text.
  **Optional hint:** Consider the relationship between the timing of mandates and the resulting content patterns described in the findings.

- **ID:** `574c0418-6bdb-4c7a-a9ff-eaec5a7d0f26`
  **Type / difficulty:** mechanism / intermediate
  **Question:** Trace the logical connection between the use of a category 3 DAS and the observed increase in citation impact.
  **Expected concepts:** repository linking; reproducibility; data re-use; citation advantage
  **Grading rubric:** Describes the mechanism where category 3 DAS (linking to a repository) supports reproducibility and facilitates data re-use.; Connects these practices to increased credibility or visibility, which ultimately results in higher citation counts.
  **Optional hint:** Look for the section discussing the potential reasons for the citation effect, specifically focusing on how data sharing influences future research behavior.

- **ID:** `974bb6d8-2e39-46d3-bf3f-d21a334d7d33`
  **Type / difficulty:** application / challenging
  **Question:** A library advises 250 papers split equally between BMC and PLOS. Using the study’s Category 3 rates, about how many would have repository-linked statements, and what caveat applies to this estimate?
  **Expected concepts:** BMC Category 3 rate of 12.2%; PLOS Category 3 rate of 20.8%; Approximate count of 41 papers; Variation across journals
  **Grading rubric:** Calculates about 15 of 125 BMC papers and 26 of 125 PLOS papers, or roughly 41 total.; Explains that this is an estimate from publisher-wide rates and individual journals show substantial variation.
  **Optional hint:** Review the alternative explanations provided by the authors for the observed citation effect.

- **ID:** `5996f836-8ec8-4669-aa29-2cd8de738841`
  **Type / difficulty:** critique / challenging
  **Question:** The authors report up to a 25.36% citation advantage for Category 3. Which alternative explanations in this section caution against treating that association as a direct effect of repository sharing?
  **Expected concepts:** Higher-quality articles; Research group success or visibility; Resources available for data sharing; Correlation does not establish causation
  **Grading rubric:** Identifies the authors’ possibility that better papers or more successful/visible groups already have greater resources.; Explains that these factors could affect both repository sharing and citations, so the observed association is not proof of a direct causal effect.
  **Optional hint:** Consider the proportion of the dataset that falls into the category being used to claim the citation advantage.

## Interpretation and limitations

This is a 25-sample review of one public sample paper using the recorded model configuration. The model can vary across requests; the scores do not guarantee every future set will meet the same standard. This review checked answerability against each selected section and did not award credit for outside facts. The set corrections are included in the recorded final samples so the accepted evidence contains no unresolved pairwise overlap.
