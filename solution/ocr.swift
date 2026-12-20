// Optional macOS offline OCR for the image-only HR documents.
import Foundation
import Vision

for file in CommandLine.arguments.dropFirst() {
    let recognize = VNRecognizeTextRequest()
    recognize.recognitionLevel = .accurate
    recognize.recognitionLanguages = ["fr-FR", "en-US"]
    let image = VNImageRequestHandler(url: URL(fileURLWithPath: file), options: [:])
    try image.perform([recognize])
    let lines = (recognize.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    print(lines.joined(separator: "\n"))
}
