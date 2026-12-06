import { useEffect, useState, type ChangeEvent } from "react";
import {
  ApiError,
  categorizeWithLlmApi,
  executeImportApi,
  listImportBatchesApi,
  listImportProfilesApi,
  listTransactionsApi,
  overrideTransactionCategoryApi,
  previewImportExecutionApi,
  previewRedactionApi,
  proposeProfileApi,
  saveImportProfileApi,
} from "../api.js";
import type {
  Account,
  InstitutionProfileInput,
  PreviewExecutionResponse,
  RedactPreviewResponse,
  StoredImportBatch,
  StoredImportProfile,
  StoredTransaction,
} from "../types.js";

export interface ImportViewProps {
  planAccounts: ReadonlyArray<Account>;
}

const DEFAULT_PROFILE_DRAFT: InstitutionProfileInput = {
  id: "synthetic-bank-chequing",
  version: 1,
  institutionName: "Synthetic Bank",
  format: "csv",
  accountType: "chequing",
  dateFormat: "YYYY-MM-DD",
  amountConvention: "signed",
  invertSign: false,
  columnMapping: {
    date: "Date",
    description: "Description",
    amount: "Amount",
  },
  transferRules: [{ pattern: "TRANSFER", matchType: "contains" }],
  dividendRules: [],
};

function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, "0");
  return `${sign}$${dollars.toLocaleString("en-CA")}.${rem}`;
}

function parseOptionalDollarsToCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const clean = trimmed.replace(/[$,\s]/g, "");
  const match = /^([+-])?(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) {
    throw new Error(`Invalid dollar balance "${raw}" (expected e.g. 1250.00 or -45.50)`);
  }
  const negative = match[1] === "-";
  const whole = Number(match[2] ?? "0");
  const fracRaw = match[3] ?? "";
  const frac =
    fracRaw.length === 0 ? 0 : fracRaw.length === 1 ? Number(fracRaw) * 10 : Number(fracRaw);
  const total = whole * 100 + frac;
  if (!Number.isSafeInteger(total)) {
    throw new Error(`Balance "${raw}" is out of range`);
  }
  const signed = negative ? -total : total;
  return signed === 0 ? 0 : signed;
}

export function ImportView({ planAccounts }: ImportViewProps) {
  const [profiles, setProfiles] = useState<StoredImportProfile[]>([]);
  const [batches, setBatches] = useState<StoredImportBatch[]>([]);
  const [transactions, setTransactions] = useState<StoredTransaction[]>([]);

  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [accountId, setAccountId] = useState<string>(planAccounts[0]?.id ?? "chequing");
  const [fileName, setFileName] = useState<string>("");
  const [rawContent, setRawContent] = useState<string>("");
  const [knownNamesInput, setKnownNamesInput] = useState<string>("");
  const [openingDollars, setOpeningDollars] = useState<string>("");
  const [closingDollars, setClosingDollars] = useState<string>("");

  const [redactionPreview, setRedactionPreview] = useState<RedactPreviewResponse | null>(null);
  const [profileJsonText, setProfileJsonText] = useState<string>(() =>
    JSON.stringify(DEFAULT_PROFILE_DRAFT, null, 2),
  );
  const [previewResult, setPreviewResult] = useState<PreviewExecutionResponse | null>(null);

  const [filterAccount, setFilterAccount] = useState<string>("");
  const [filterCategory, setFilterCategory] = useState<string>("");
  const [categoryEdits, setCategoryEdits] = useState<Record<string, string>>({});
  const [saveRuleFlags, setSaveRuleFlags] = useState<Record<string, boolean>>({});

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  function describeError(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.issues && err.issues.length > 0) {
        return `${err.message}: ${err.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`;
      }
      return err.message;
    }
    return err instanceof Error ? err.message : "Unexpected error";
  }

  async function refreshAll(
    nextAccountFilter = filterAccount,
    nextCategoryFilter = filterCategory,
  ) {
    const [loadedProfiles, loadedBatches, loadedTx] = await Promise.all([
      listImportProfilesApi(),
      listImportBatchesApi(nextAccountFilter || undefined),
      listTransactionsApi({
        accountId: nextAccountFilter || undefined,
        category: nextCategoryFilter || undefined,
      }),
    ]);
    setProfiles(loadedProfiles);
    setBatches(loadedBatches);
    setTransactions(loadedTx);
    if (!selectedProfileId && loadedProfiles[0]) {
      setSelectedProfileId(loadedProfiles[0].id);
      setProfileJsonText(JSON.stringify(loadedProfiles[0].profile, null, 2));
    }
  }

  useEffect(() => {
    void refreshAll().catch((err: unknown) => setErrorMsg(describeError(err)));
  }, []);

  function parseKnownNames(): string[] {
    return knownNamesInput
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const text = await file.text();
    setFileName(file.name);
    setRawContent(text);
    // Reset previews whenever file changes so user sees fresh redaction & row preview
    setRedactionPreview(null);
    setPreviewResult(null);
  }

  function handleSelectSavedProfile(id: string) {
    setSelectedProfileId(id);
    setPreviewResult(null);
    const found = profiles.find((p) => p.id === id);
    if (found) {
      setProfileJsonText(JSON.stringify(found.profile, null, 2));
    }
  }

  async function handlePreviewRedaction() {
    if (!rawContent.trim()) {
      setErrorMsg("Upload or paste a CSV or OFX/QFX statement first.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await previewRedactionApi({
        rawContent,
        knownNames: parseKnownNames(),
      });
      setRedactionPreview(res);
      setStatusMsg(
        `Prepared redacted sample (${res.redactedSample.redactionCount} sensitive items masked). No LLM call has been made yet.`,
      );
    } catch (err) {
      setErrorMsg(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleProposeProfileWithLlm() {
    if (!redactionPreview) {
      setErrorMsg("Preview the redacted payload before sending a sample to the LLM.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await proposeProfileApi({
        rawContent,
        knownNames: parseKnownNames(),
      });
      setProfileJsonText(JSON.stringify(res.profile, null, 2));
      setPreviewResult(null);
      setStatusMsg(
        `LLM proposed profile "${res.profile.id}". Review the JSON below, preview parsed rows, and click Approve & Save Profile to persist it.`,
      );
    } catch (err) {
      setErrorMsg(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveAndSaveProfile() {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const parsedJson = JSON.parse(profileJsonText) as InstitutionProfileInput;
      const saved = await saveImportProfileApi(parsedJson);
      await refreshAll();
      setSelectedProfileId(saved.id);
      setProfileJsonText(JSON.stringify(saved.profile, null, 2));
      setStatusMsg(
        `Approved and saved profile "${saved.id}" (v${saved.version})${saved.filePath ? ` at ${saved.filePath}` : ""}.`,
      );
    } catch (err) {
      setErrorMsg(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewExecution() {
    if (!rawContent.trim()) {
      setErrorMsg("Upload or paste a CSV or OFX/QFX statement first.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const profileObj = JSON.parse(profileJsonText) as InstitutionProfileInput;
      const openingCents = parseOptionalDollarsToCents(openingDollars);
      const closingCents = parseOptionalDollarsToCents(closingDollars);

      const res = await previewImportExecutionApi({
        rawContent,
        profile: profileObj,
        accountId: accountId.trim() || "chequing",
        ...(openingCents !== null ? { openingCents } : {}),
        ...(closingCents !== null ? { closingCents } : {}),
      });
      setPreviewResult(res);
    } catch (err) {
      setErrorMsg(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleExecuteImport() {
    if (!selectedProfileId) {
      setErrorMsg("Approve & save the institution profile first, or select an existing profile.");
      return;
    }
    if (!previewResult || !previewResult.reconciliation.ok) {
      setErrorMsg("Run parsed-row preview and ensure reconciliation passes before saving.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const openingCents = parseOptionalDollarsToCents(openingDollars);
      const closingCents = parseOptionalDollarsToCents(closingDollars);

      const res = await executeImportApi({
        rawContent,
        fileName: fileName.trim() || "statement-import.csv",
        profileId: selectedProfileId,
        accountId: accountId.trim() || "chequing",
        ...(openingCents !== null ? { openingCents } : {}),
        ...(closingCents !== null ? { closingCents } : {}),
      });
      setStatusMsg(
        `Imported ${res.importedCount} transaction(s) (${res.duplicateCount} duplicate(s) skipped). Raw audit file: ${res.batch.rawFilePath}`,
      );
      setPreviewResult(null);
      await refreshAll();
    } catch (err) {
      setErrorMsg(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleOverrideCategory(tx: StoredTransaction) {
    const nextCategory = (categoryEdits[tx.id] ?? tx.category).trim();
    if (!nextCategory) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saveRule = Boolean(saveRuleFlags[tx.id]);
      await overrideTransactionCategoryApi(tx.id, {
        category: nextCategory,
        saveRule,
        rulePattern: tx.normalizedDescription,
      });
      setStatusMsg(
        `Updated category to "${nextCategory}"${saveRule ? " and saved reusable merchant rule" : ""}.`,
      );
      await refreshAll();
    } catch (err) {
      setErrorMsg(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyFilter(nextAcc: string, nextCat: string) {
    setFilterAccount(nextAcc);
    setFilterCategory(nextCat);
    setBusy(true);
    setErrorMsg(null);
    try {
      await refreshAll(nextAcc, nextCat);
    } catch (err) {
      setErrorMsg(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleLlmCategorizeUnmatched() {
    const unmatched = transactions
      .filter((t) => t.category === "uncategorized" && !t.categoryOverridden)
      .map((t) => t.normalizedDescription);
    if (unmatched.length === 0) {
      setStatusMsg("No uncategorized transactions need LLM classification.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await categorizeWithLlmApi({
        descriptions: unmatched,
        knownNames: parseKnownNames(),
        approveAndSaveRules: true,
      });
      setStatusMsg(
        `Cached ${res.savedRules.length} new merchant rule(s) from redacted merchant descriptions.`,
      );
      await refreshAll();
    } catch (err) {
      setErrorMsg(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {errorMsg && <div className="alert error">{errorMsg}</div>}
      {statusMsg && <div className="alert info">{statusMsg}</div>}

      <div className="grid-2">
        <div className="card">
          <h2>1. Upload Statement &amp; Redaction Preview</h2>
          <p style={{ fontSize: "0.85rem", color: "var(--muted)", marginTop: 0 }}>
            Supports CSV and OFX/QFX statements. Deterministic code parses every row into integer
            cents; the LLM is optional and only sees a redacted sample after you preview it.
          </p>

          <div className="form-grid" style={{ marginBottom: "12px" }}>
            <div className="field">
              <label htmlFor="import-file-input">Statement File (.csv, .ofx, .qfx)</label>
              <input
                id="import-file-input"
                type="file"
                accept=".csv,.ofx,.qfx,.txt"
                onChange={(e) => void handleFileUpload(e)}
              />
            </div>
            <div className="field">
              <label htmlFor="import-account-id">Target Account ID</label>
              <input
                id="import-account-id"
                list="plan-account-options"
                value={accountId}
                onChange={(e) => {
                  setAccountId(e.target.value);
                  setPreviewResult(null);
                }}
              />
              <datalist id="plan-account-options">
                {planAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.type})
                  </option>
                ))}
              </datalist>
            </div>
          </div>

          <div className="form-grid" style={{ marginBottom: "12px" }}>
            <div className="field">
              <label htmlFor="import-opening-bal">Opening Balance ($, optional)</label>
              <input
                id="import-opening-bal"
                placeholder="e.g. 1000.00"
                value={openingDollars}
                onChange={(e) => {
                  setOpeningDollars(e.target.value);
                  setPreviewResult(null);
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="import-closing-bal">Closing Balance ($, optional)</label>
              <input
                id="import-closing-bal"
                placeholder="e.g. 2625.45"
                value={closingDollars}
                onChange={(e) => {
                  setClosingDollars(e.target.value);
                  setPreviewResult(null);
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="import-known-names">Extra Names to Redact (comma-separated)</label>
              <input
                id="import-known-names"
                placeholder="e.g. Alex Rivera, Jordan Taylor"
                value={knownNamesInput}
                onChange={(e) => {
                  setKnownNamesInput(e.target.value);
                  setRedactionPreview(null);
                }}
              />
            </div>
          </div>

          <div className="field" style={{ marginBottom: "12px" }}>
            <label htmlFor="import-raw-textarea">
              Statement Content{" "}
              {fileName ? `(${fileName})` : "(upload file or paste synthetic sample)"}
            </label>
            <textarea
              id="import-raw-textarea"
              rows={6}
              value={rawContent}
              onChange={(e) => {
                setRawContent(e.target.value);
                setRedactionPreview(null);
                setPreviewResult(null);
              }}
            />
          </div>

          <div className="inline-controls">
            <button
              className="btn"
              type="button"
              disabled={busy || !rawContent.trim()}
              onClick={() => void handlePreviewRedaction()}
            >
              Preview Redacted Payload
            </button>
            <button
              className="btn primary"
              type="button"
              disabled={busy || !redactionPreview}
              onClick={() => void handleProposeProfileWithLlm()}
            >
              Send Redacted Sample to LLM &amp; Propose Profile
            </button>
          </div>

          {redactionPreview && (
            <div style={{ marginTop: "12px" }}>
              <div className="row-header">
                <strong>Exact Redacted Payload (Outbound LLM Preview)</strong>
                <span className="badge projected">
                  {redactionPreview.redactedSample.redactionCount} masked
                </span>
              </div>
              <pre className="code-preview">{redactionPreview.redactedPromptPreview}</pre>
            </div>
          )}
        </div>

        <div className="card">
          <h2>2. Institution Profile</h2>
          <div className="field" style={{ marginBottom: "12px" }}>
            <label htmlFor="saved-profile-select">Saved Profiles</label>
            <select
              id="saved-profile-select"
              value={selectedProfileId}
              onChange={(e) => handleSelectSavedProfile(e.target.value)}
            >
              <option value="">-- Select a saved profile --</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.institutionName} — {p.id} (v{p.version}, {p.format.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div className="field" style={{ marginBottom: "12px" }}>
            <label htmlFor="profile-json-editor">Profile Specification (Zod-validated JSON)</label>
            <textarea
              id="profile-json-editor"
              rows={14}
              value={profileJsonText}
              onChange={(e) => {
                setProfileJsonText(e.target.value);
                setPreviewResult(null);
              }}
            />
          </div>

          <div className="inline-controls">
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={() => void handleApproveAndSaveProfile()}
            >
              Approve &amp; Save Profile
            </button>
            <button
              className="btn primary"
              type="button"
              disabled={busy || !rawContent.trim()}
              onClick={() => void handlePreviewExecution()}
            >
              Preview Parsed Rows &amp; Check Reconciliation
            </button>
          </div>
        </div>
      </div>

      {previewResult && (
        <div className="card">
          <div className="row-header">
            <h2>3. Parsed Rows Preview &amp; Reconciliation Check</h2>
            <span
              className={`badge ${
                previewResult.reconciliation.status === "reconciled"
                  ? "final"
                  : previewResult.reconciliation.status === "failed"
                    ? "failed"
                    : "projected"
              }`}
            >
              Reconciliation: {previewResult.reconciliation.status}
            </span>
          </div>

          {!previewResult.reconciliation.ok && (
            <div className="alert error">
              <strong>Blocking Reconciliation Mismatch:</strong>{" "}
              {previewResult.reconciliation.error}
            </div>
          )}

          <div className="grid-4">
            <div className="metric-card">
              <div className="metric-label">Parsed Rows</div>
              <div className="metric-value">{previewResult.rows.length}</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">New Unique Rows</div>
              <div className="metric-value">{previewResult.newCount}</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">Duplicates Skipped</div>
              <div className="metric-value">{previewResult.duplicateCount}</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">Net Change</div>
              <div className="metric-value">
                {formatCents(previewResult.reconciliation.netChangeCents)}
              </div>
            </div>
          </div>

          <div className="table-wrap" style={{ marginBottom: "12px" }}>
            <table>
              <thead>
                <tr>
                  <th>Row #</th>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Kind</th>
                  <th>Category</th>
                  <th>Duplicate?</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {previewResult.rows.map((row) => (
                  <tr key={`${row.sourceRowIndex}-${row.hash}`}>
                    <td>{row.sourceRowIndex}</td>
                    <td>{row.date}</td>
                    <td>{row.description}</td>
                    <td>{row.kind}</td>
                    <td>{row.category}</td>
                    <td>{row.isDuplicate ? "Duplicate (skip)" : "New"}</td>
                    <td>{formatCents(row.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="inline-controls">
            <button
              className="btn primary"
              type="button"
              disabled={busy || !selectedProfileId || !previewResult.reconciliation.ok}
              onClick={() => void handleExecuteImport()}
            >
              Confirm &amp; Save Import Batch
            </button>
            {!selectedProfileId && (
              <span style={{ fontSize: "0.82rem", color: "var(--warn-text)" }}>
                Approve &amp; save the profile above before committing the batch.
              </span>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <div className="row-header">
          <h2>Imported Transactions ({transactions.length})</h2>
          <div className="inline-controls">
            <input
              placeholder="Filter accountId..."
              value={filterAccount}
              onChange={(e) => void handleApplyFilter(e.target.value, filterCategory)}
            />
            <input
              placeholder="Filter category..."
              value={filterCategory}
              onChange={(e) => void handleApplyFilter(filterAccount, e.target.value)}
            />
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={() => void handleLlmCategorizeUnmatched()}
            >
              LLM Categorise Unmatched Merchants
            </button>
          </div>
        </div>

        {transactions.length === 0 ? (
          <p style={{ color: "var(--muted)", margin: 0 }}>No imported transactions yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Account</th>
                  <th>Description</th>
                  <th>Source Row</th>
                  <th>Amount</th>
                  <th>Category Override</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => {
                  const editedCat = categoryEdits[tx.id] ?? tx.category;
                  return (
                    <tr key={tx.id}>
                      <td>{tx.date}</td>
                      <td>{tx.accountId}</td>
                      <td title={tx.normalizedDescription}>{tx.description}</td>
                      <td>#{tx.sourceRowIndex}</td>
                      <td>{formatCents(tx.amountCents)}</td>
                      <td>
                        <div className="inline-controls" style={{ justifyContent: "flex-end" }}>
                          <input
                            aria-label={`Category for ${tx.description}`}
                            value={editedCat}
                            style={{ width: "140px" }}
                            onChange={(e) =>
                              setCategoryEdits((prev) => ({
                                ...prev,
                                [tx.id]: e.target.value,
                              }))
                            }
                          />
                          <label style={{ fontSize: "0.78rem", display: "flex", gap: "4px" }}>
                            <input
                              type="checkbox"
                              checked={Boolean(saveRuleFlags[tx.id])}
                              onChange={(e) =>
                                setSaveRuleFlags((prev) => ({
                                  ...prev,
                                  [tx.id]: e.target.checked,
                                }))
                              }
                            />
                            Rule
                          </label>
                          <button
                            className="btn"
                            type="button"
                            disabled={busy}
                            onClick={() => void handleOverrideCategory(tx)}
                          >
                            Save
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {batches.length > 0 && (
        <div className="card">
          <h3>Import Batches Audit Trail</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Imported At</th>
                  <th>File</th>
                  <th>Account</th>
                  <th>Profile</th>
                  <th>Reconciliation</th>
                  <th>Imported / Duplicates</th>
                  <th>Raw File Path</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td>{b.importedAt}</td>
                    <td>{b.fileName}</td>
                    <td>{b.accountId}</td>
                    <td>
                      {b.profileId} (v{b.profileVersion})
                    </td>
                    <td>{b.reconciliationStatus}</td>
                    <td>
                      {b.importedCount} / {b.duplicateCount}
                    </td>
                    <td>{b.rawFilePath}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
