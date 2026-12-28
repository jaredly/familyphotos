// Reads {"key","path"} lines and writes {"key","print","faces"} lines, one reply per request.
import Foundation
import Vision

func reply(_ value: [String: Any]) {
  var data = try! JSONSerialization.data(withJSONObject: value)
  data.append(10)
  FileHandle.standardOutput.write(data)
}
reply(["ready": true])
while let line = readLine() {
  autoreleasepool {
    guard
      let item = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: String],
      let key = item["key"], let path = item["path"]
    else { return reply(["error": "Invalid request"]) }
    do {
      let request = VNGenerateImageFeaturePrintRequest()
      let find = VNDetectFaceRectanglesRequest()
      try VNImageRequestHandler(url: URL(fileURLWithPath: path), options: [:]).perform([request, find])
      guard let print = request.results?.first, print.elementType == .float else {
        return reply(["key": key, "error": "No feature print"])
      }
      // Vision measures from the bottom. Reply with [left, top, right, bottom].
      var faces: [[Double]] = []
      for face in find.results ?? [] {
        let box: CGRect = face.boundingBox
        faces.append([box.minX, 1 - box.maxY, box.maxX, 1 - box.minY].map { Double($0) })
      }
      reply(["key": key, "print": print.data.base64EncodedString(), "faces": faces])
    } catch { reply(["key": key, "error": error.localizedDescription]) }
  }
}
