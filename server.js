const express = require("express");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const s3 = require("./s3");
const {
  ListBucketsCommand,
  CreateBucketCommand,
  DeleteBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  DeleteObjectsCommand,
  CopyObjectCommand,
  PutBucketCorsCommand,
} = require("@aws-sdk/client-s3");
const archiver = require("archiver");

const app = express();
const PORT = 4000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const upload = multer({ dest: path.join(__dirname, "uploads") });

function decodeFileName(name) {
  try {
    return Buffer.from(name, "latin1").toString("utf8");
  } catch {
    return name;
  }
}

function streamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function normalizePrefix(prefix = "") {
  if (!prefix) return "";
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
}

function buildDownloadFileName(key) {
  const baseName = key.split("/").pop() || key;
  return encodeURIComponent(baseName);
}

/**
 * health
 */
app.get("/api/health", (req, res) => {
  res.json({ ok: true });
});

/**
 * bucket list
 */
app.get("/api/buckets", async (req, res) => {
  try {
    const result = await s3.send(new ListBucketsCommand({}));
    res.json({
      buckets: (result.Buckets || []).map((b) => ({
        name: b.Name,
        creationDate: b.CreationDate,
      })),
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "버킷 목록 조회 실패", error: error.message });
  }
});

/**
 * create bucket
 */
app.post("/api/buckets", async (req, res) => {
  try {
    const { bucketName } = req.body;

    if (!bucketName) {
      return res.status(400).json({ message: "bucketName이 필요합니다." });
    }

    await s3.send(new CreateBucketCommand({ Bucket: bucketName }));
    res.json({ message: "버킷 생성 완료" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "버킷 생성 실패", error: error.message });
  }
});

/**
 * empty bucket
 */
async function emptyBucket(bucket) {
  let continuationToken = undefined;

  while (true) {
    const listed = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        ContinuationToken: continuationToken,
      }),
    );

    const contents = listed.Contents || [];
    if (contents.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: contents.map((obj) => ({ Key: obj.Key })),
          },
        }),
      );
    }

    if (!listed.IsTruncated) break;
    continuationToken = listed.NextContinuationToken;
  }
}

/**
 * delete bucket
 * ?force=true 이면 먼저 비움
 */
app.delete("/api/buckets/:bucketName", async (req, res) => {
  try {
    const { bucketName } = req.params;
    const { force } = req.query;

    if (force === "true") {
      await emptyBucket(bucketName);
    }

    await s3.send(new DeleteBucketCommand({ Bucket: bucketName }));
    res.json({ message: "버킷 삭제 완료" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "버킷 삭제 실패", error: error.message });
  }
});

/**
 * object list with folder browsing
 * GET /api/objects?bucket=x&prefix=a/b/&q=keyword
 */
app.get("/api/objects", async (req, res) => {
  try {
    const { bucket, q = "" } = req.query;
    let { prefix = "" } = req.query;

    if (!bucket) {
      return res.status(400).json({ message: "bucket query가 필요합니다." });
    }

    prefix = normalizePrefix(prefix);

    const result = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        Delimiter: "/",
      }),
    );

    const folders = (result.CommonPrefixes || []).map((item) => ({
      prefix: item.Prefix,
      name: item.Prefix.slice(prefix.length).replace(/\/$/, ""),
      type: "folder",
    }));

    const objects = (result.Contents || [])
      .filter((obj) => obj.Key !== prefix)
      .map((obj) => ({
        key: obj.Key,
        name: obj.Key.slice(prefix.length),
        size: obj.Size,
        lastModified: obj.LastModified,
        type: "file",
      }));

    const keyword = String(q).trim().toLowerCase();
    const filteredFolders = keyword
      ? folders.filter((f) => f.name.toLowerCase().includes(keyword))
      : folders;

    const filteredObjects = keyword
      ? objects.filter((o) => o.name.toLowerCase().includes(keyword))
      : objects;

    res.json({
      prefix,
      folders: filteredFolders,
      objects: filteredObjects,
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "오브젝트 목록 조회 실패", error: error.message });
  }
});

/**
 * upload file
 * body: bucket, prefix(optional), file
 */
app.post("/api/upload", upload.single("file"), async (req, res) => {
  try {
    const { bucket } = req.body;
    const prefix = normalizePrefix(req.body.prefix || "");
    const file = req.file;

    if (!bucket) {
      return res.status(400).json({ message: "bucket이 필요합니다." });
    }

    if (!file) {
      return res.status(400).json({ message: "file이 필요합니다." });
    }

    const decodedName = decodeFileName(file.originalname);
    const key = `${prefix}${decodedName}`;
    const fileStream = fs.createReadStream(file.path);

    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: fileStream,
        ContentType: file.mimetype,
      }),
    );

    fs.unlinkSync(file.path);

    res.json({
      message: "업로드 완료",
      key,
      fileName: decodedName,
      contentType: file.mimetype,
    });
  } catch (error) {
    console.error(error);

    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }

    res.status(500).json({ message: "업로드 실패", error: error.message });
  }
});

/**
 * create folder placeholder
 */
app.post("/api/folder", async (req, res) => {
  try {
    const { bucket, prefix, folderName } = req.body;

    if (!bucket || !folderName) {
      return res
        .status(400)
        .json({ message: "bucket, folderName이 필요합니다." });
    }

    const normalizedPrefix = normalizePrefix(prefix || "");
    const key = `${normalizedPrefix}${folderName}/`;

    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: "",
        ContentType: "application/x-directory",
      }),
    );

    res.json({ message: "폴더 생성 완료", key });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "폴더 생성 실패", error: error.message });
  }
});

/**
 * download file
 */
app.get("/api/download", async (req, res) => {
  try {
    const { bucket, key } = req.query;

    if (!bucket || !key) {
      return res.status(400).json({ message: "bucket, key가 필요합니다." });
    }

    const head = await s3.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );

    const result = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );

    const encodedFileName = buildDownloadFileName(key);

    res.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodedFileName}`,
    );
    res.setHeader(
      "Content-Type",
      head.ContentType || "application/octet-stream",
    );

    result.Body.pipe(res);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "다운로드 실패", error: error.message });
  }
});

/**
 * delete file
 */
app.delete("/api/object", async (req, res) => {
  try {
    const { bucket, key } = req.query;

    if (!bucket || !key) {
      return res.status(400).json({ message: "bucket, key가 필요합니다." });
    }

    await s3.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );

    res.json({ message: "삭제 완료" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "삭제 실패", error: error.message });
  }
});

/**
 * object metadata
 */
app.get("/api/object/meta", async (req, res) => {
  try {
    const { bucket, key } = req.query;

    if (!bucket || !key) {
      return res.status(400).json({ message: "bucket, key가 필요합니다." });
    }

    const result = await s3.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );

    // 반환할 메타데이터 객체 구성
    const responseData = {
      key,
      contentType: result.ContentType || null,
      contentLength: result.ContentLength ?? null,
      lastModified: result.LastModified ?? null,
      etag: result.ETag ?? null,
      expires: result.Expires ?? null, // S3 오브젝트의 Expires 값 추가
      metadata: result.Metadata || {}, // S3 업로드 시 사용한 사용자 정의 메타데이터 전부 포함
      cacheControl: result.CacheControl ?? null,
      contentDisposition: result.ContentDisposition ?? null,
      contentEncoding: result.ContentEncoding ?? null,
      serverSideEncryption: result.ServerSideEncryption ?? null,
      storageClass: result.StorageClass ?? null,
      versionId: result.VersionId ?? null,
      // result 원본 객체에서 위에서 명시하지 않은 다른 모든 S3 시스템 메타데이터 속성들도 포함
      ...result,
    };

    // AWS SDK v3 응답에 포함되는 내부 통신용 메타데이터($metadata)는 화면에 불필요하므로 제거
    delete responseData.$metadata;

    res.json(responseData);
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "메타데이터 조회 실패", error: error.message });
  }
});

/**
 * preview
 */
app.get("/api/preview", async (req, res) => {
  try {
    const { bucket, key } = req.query;

    if (!bucket || !key) {
      return res.status(400).json({ message: "bucket, key가 필요합니다." });
    }

    const head = await s3.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );

    const result = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );

    const contentType = head.ContentType || "application/octet-stream";

    if (contentType.startsWith("image/")) {
      res.setHeader("Content-Type", contentType);
      return result.Body.pipe(res);
    }

    if (
      contentType.startsWith("text/") ||
      contentType.includes("json") ||
      key.endsWith(".txt") ||
      key.endsWith(".json") ||
      key.endsWith(".md") ||
      key.endsWith(".csv") ||
      key.endsWith(".log") ||
      key.endsWith(".xml")
    ) {
      const buffer = await streamToBuffer(result.Body);
      return res.json({
        type: "text",
        contentType,
        content: buffer.toString("utf-8"),
      });
    }

    return res.json({
      type: "unsupported",
      contentType,
      message: "이 파일 형식은 미리보기를 지원하지 않습니다.",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "미리보기 실패", error: error.message });
  }
});

/**
 * presigned download url
 */
app.get("/api/presign/download", async (req, res) => {
  try {
    const { bucket, key } = req.query;

    if (!bucket || !key) {
      return res.status(400).json({ message: "bucket, key가 필요합니다." });
    }

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    });

    const url = await getSignedUrl(s3, command, { expiresIn: 3600 });
    res.json({ url, expiresIn: 3600 });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "Presigned URL 생성 실패", error: error.message });
  }
});

app.get("/api/zip", async (req, res) => {
  try {
    const { bucket, prefix = "" } = req.query;

    if (!bucket) {
      return res.status(400).json({ message: "bucket 필요" });
    }

    const archive = archiver("zip");

    res.setHeader(
      "Content-Disposition",
      `attachment; filename=${encodeURIComponent(prefix || "download")}.zip`,
    );

    archive.pipe(res);

    let token;

    while (true) {
      const result = await s3.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: token,
        }),
      );

      for (const obj of result.Contents || []) {
        const file = await s3.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: obj.Key,
          }),
        );

        archive.append(file.Body, { name: obj.Key.replace(prefix, "") });
      }

      if (!result.IsTruncated) break;
      token = result.NextContinuationToken;
    }

    archive.finalize();
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "ZIP 생성 실패" });
  }
});

app.post("/api/object/rename", async (req, res) => {
  try {
    const { bucket, oldKey, newKey } = req.body;

    if (!bucket || !oldKey || !newKey) {
      return res
        .status(400)
        .json({ message: "bucket, oldKey, newKey가 필요합니다." });
    }

    // x-amz-copy-source 는 URL-encoded 필요
    const encodedCopySource = `${encodeURIComponent(bucket)}/${oldKey
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/")}`;

    await s3.send(
      new CopyObjectCommand({
        Bucket: bucket,
        CopySource: encodedCopySource,
        Key: newKey,
      }),
    );

    await s3.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: oldKey,
      }),
    );

    res.json({ message: "rename 완료", oldKey, newKey });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "rename 실패", error: error.message });
  }
});

app.get("/api/object/thumb", async (req, res) => {
  try {
    const { bucket, key } = req.query;

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    });

    const url = await getSignedUrl(s3, command, { expiresIn: 3600 });

    res.json({ url });
  } catch (err) {
    res.status(500).json({ message: "thumb 생성 실패" });
  }
});

app.get("/api/tree", async (req, res) => {
  try {
    const { bucket } = req.query;

    if (!bucket) {
      return res.status(400).json({ message: "bucket required" });
    }

    let token;
    const tree = {};

    while (true) {
      const result = await s3.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          ContinuationToken: token,
        }),
      );

      for (const obj of result.Contents || []) {
        const parts = obj.Key.split("/");

        let node = tree;

        parts.forEach((p, index) => {
          if (!node[p]) {
            node[p] = {
              name: p,
              children: {},
              key: parts.slice(0, index + 1).join("/"),
            };
          }

          node = node[p].children;
        });
      }

      if (!result.IsTruncated) break;
      token = result.NextContinuationToken;
    }

    res.json(tree);
  } catch (err) {
    console.error(err);

    res.status(500).json({ message: "tree error" });
  }
});

app.post("/api/batch-zip-copy", async (req, res) => {
  try {
    // preserveFolder 파라미터 추가 수신
    const { sourceBucket, keys, targetBucket, targetPrefix, preserveFolder } =
      req.body;

    if (!keys?.length) {
      return res.status(400).json({ message: "keys required" });
    }

    const archive = archiver("zip");
    const buffers = [];
    archive.on("data", (d) => buffers.push(d));

    for (const key of keys) {
      const file = await s3.send(
        new GetObjectCommand({
          Bucket: sourceBucket,
          Key: key,
        }),
      );

      // 체크박스 값에 따라 파일명에 경로를 포함할지 결정
      const fileName = preserveFolder ? key : key.split("/").pop();
      archive.append(file.Body, { name: fileName });
    }

    await archive.finalize();

    const zipBuffer = Buffer.concat(buffers);
    const zipKey = `${targetPrefix || ""}archive_${Date.now()}.zip`;

    await s3.send(
      new PutObjectCommand({
        Bucket: targetBucket,
        Key: zipKey,
        Body: zipBuffer,
        ContentType: "application/zip",
      }),
    );

    res.json({
      message: "zip copied",
      key: zipKey,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "batch zip error" });
  }
});

app.post("/api/delete-batch", async (req, res) => {
  try {
    const { bucket, keys } = req.body;

    if (!bucket || !keys || !keys.length) {
      return res.status(400).json({ message: "bucket, keys가 필요합니다." });
    }

    await s3.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: {
          Objects: keys.map((key) => ({ Key: key })),
        },
      }),
    );

    res.json({ message: "선택된 파일 삭제 완료" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "다건 삭제 실패", error: error.message });
  }
});

/**
 * delete folder (only if empty)
 */
app.post("/api/delete-folder", async (req, res) => {
  try {
    const { bucket, prefix } = req.body;

    if (!bucket || !prefix) {
      return res.status(400).json({ message: "bucket, prefix가 필요합니다." });
    }

    const listed = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
      }),
    );

    const contents = listed.Contents || [];
    // 폴더 자신(prefix)을 제외한 다른 파일이나 하위 폴더가 존재하는지 확인
    const hasFiles = contents.some((obj) => obj.Key !== prefix);

    if (hasFiles) {
      return res
        .status(400)
        .json({ message: "폴더가 비어있지 않아 삭제할 수 없습니다." });
    }

    // 파일이 없다면 폴더 Placeholder 객체 삭제
    if (contents.length > 0) {
      await s3.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: prefix,
        }),
      );
    }

    res.json({ message: "폴더 삭제 완료" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "폴더 삭제 실패", error: error.message });
  }
});

/**
 * download selected files as zip
 */
app.post("/api/download-batch-zip", async (req, res) => {
  try {
    const { bucket, keys } = req.body;

    if (!bucket || !keys || !keys.length) {
      return res.status(400).json({ message: "bucket, keys가 필요합니다." });
    }

    const archive = archiver("zip");

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="selected_files.zip"`,
    );
    res.setHeader("Content-Type", "application/zip");

    archive.pipe(res);

    for (const key of keys) {
      const file = await s3.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
        }),
      );
      // 원래 폴더 구조를 유지하며 압축
      archive.append(file.Body, { name: key });
    }

    await archive.finalize();
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "선택 파일 압축 실패" });
  }
});

app.post("/api/buckets/:bucketName/cors", async (req, res) => {
  try {
    const { bucketName } = req.params;

    const command = new PutBucketCorsCommand({
      Bucket: bucketName,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedHeaders: ["*"],
            AllowedMethods: ["GET", "PUT", "POST", "DELETE", "HEAD"],
            AllowedOrigins: ["*"], // 실제 운영 환경에서는 특정 도메인으로 제한하는 것이 좋습니다.
            ExposeHeaders: ["ETag"],
          },
        ],
      },
    });

    await s3.send(command);
    res.json({ message: "CORS 설정 완료" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "CORS 설정 실패", error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`Server running: http://localhost:${PORT}`);
});
