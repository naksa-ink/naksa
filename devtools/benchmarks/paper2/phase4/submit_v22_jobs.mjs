/**
 * v2.2.0 RERUN variant of submit_vertex_jobs.mjs. Same infrastructure, new image tag (:v22) and the three V22 conditions only.
 * Submits and monitors the 3 parallel, auto-terminating Google Cloud Vertex AI
 * Custom Jobs in `us-central1` for Paper 2 Phase 4:
 *   1. `naksa-p4-vertex-gemini` (CPU `n1-standard-8`): `gemini-4-carbon`, `gemini-helium`
 *   2. `naksa-p4-a100-glimmer30b` (Spot `a2-highgpu-1g`, 1x NVIDIA_TESLA_A100 40GB): `muse-glimmer-1.5:30b`
 *   3. `naksa-p4-a100-gemma-qwen` (Spot `a2-highgpu-1g`, 1x NVIDIA_TESLA_A100 40GB): `gemma4:12b`, `qwen3.5:9b` + 120-case & 36-step extras
 */
import { execSync } from 'node:child_process';

const PROJECT_ID = 'project-b696c0c8-7e97-4763-8bd';
const LOCATION = 'us-central1';
const IMAGE_URI = `us-central1-docker.pkg.dev/${PROJECT_ID}/nexus-repo/naksa-paper2-phase4:${process.env.IMAGE_TAG || 'v22'}`;
const SERVICE_ACCOUNT = `naksa-paper2-bench@${PROJECT_ID}.iam.gserviceaccount.com`;
const GCS_PREFIX = 'gs://nexus-state-790950839978/paper2-phase4';

function getToken() {
  return execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
}

async function submitCustomJob(displayName, machineSpec, args, isSpot = false) {
  const token = getToken();
  const body = {
    displayName,
    jobSpec: {
      serviceAccount: SERVICE_ACCOUNT,
      workerPoolSpecs: [
        {
          machineSpec,
          replicaCount: '1',
          diskSpec: {
            bootDiskType: 'pd-ssd',
            bootDiskSizeGb: 200,
          },
          containerSpec: {
            imageUri: IMAGE_URI,
            args,
            env: [
              { name: 'GCP_PROJECT_ID', value: PROJECT_ID },
              { name: 'GCS_CHECKPOINT_PREFIX', value: GCS_PREFIX },
            ],
          },
        },
      ],
      scheduling: {
        timeout: '7200s',
        ...(isSpot ? { strategy: 'SPOT' } : {}),
      },
    },
  };

  const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT_ID}/locations/${LOCATION}/customJobs`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-goog-user-project': PROJECT_ID,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Failed to submit ${displayName}: ${JSON.stringify(data)}`);
  }
  console.log(`Submitted ${displayName} -> ${data.name} (state=${data.state})`);
  return data.name;
}

async function getJobStatus(jobName) {
  const token = getToken();
  const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/${jobName}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-goog-user-project': PROJECT_ID,
    },
  });
  return res.json();
}

async function main() {
  const mode = process.argv[2] || 'submit';
  if (mode === 'status') {
    const names = process.argv.slice(3);
    for (const n of names) {
      const st = await getJobStatus(n);
      console.log(st.displayName, '->', st.state, st.error ? JSON.stringify(st.error) : '');
    }
    return;
  }

  const ts = Date.now();
  const COMMON = ['--conditions', process.env.CONDITIONS || 'V22-Core6,V22-Full27,V22-Critique', '--run-extras', 'false', '--skip-vlm', 'true', '--gcs-prefix', GCS_PREFIX];
  const cpu = { machineType: 'n1-standard-8' };
  const a100 = { machineType: 'a2-highgpu-1g', acceleratorType: 'NVIDIA_TESLA_A100', acceleratorCount: 1 };
  const jobs = [];
  jobs.push(await submitCustomJob(`naksa-v22-gemini31pro-${ts}`, cpu, ['--models', 'gemini-3.1-pro-preview', '--concurrency', '1', '--tag', `${process.env.TAG_PREFIX || 'v22'}_vertex_gemini31_pro`, ...COMMON], false));
  jobs.push(await submitCustomJob(`naksa-v22-gemini38flash-${ts}`, cpu, ['--models', 'gemini-3.8-flash', '--concurrency', '2', '--tag', `${process.env.TAG_PREFIX || 'v22'}_vertex_gemini38_flash`, ...COMMON], false));
  jobs.push(await submitCustomJob(`naksa-v22-a100-glimmer30b-${ts}`, a100, ['--models', 'muse-glimmer-1.5:30b', '--concurrency', '2', '--tag', `${process.env.TAG_PREFIX || 'v22'}_a100_glimmer30b`, ...COMMON], true));
  jobs.push(await submitCustomJob(`naksa-v22-a100-gemma-qwen-${ts}`, a100, ['--models', 'gemma4:12b,qwen3.5:9b', '--concurrency', '2', '--tag', `${process.env.TAG_PREFIX || 'v22'}_a100_gemma12b_qwen9b`, ...COMMON], true));
  console.log('\nALL_V22_JOBS_JSON=' + JSON.stringify(jobs));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
